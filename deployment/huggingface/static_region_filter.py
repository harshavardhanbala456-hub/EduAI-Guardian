"""
Per-session spatial occupancy grid to suppress stationary background false positives
(e.g. wall shelves, lamps, picture frames misclassified as `cell phone` or `headphone`).

Adapted conceptually from SentinelVision's StaticRegionFilter (pure geometry, wall-clock
seconds, no brittle IoU box tracking):
  - Divides normalized frame space [0..1] into coarse grid cells.
  - Marks cells occupied by target classes (`cell phone`, `headphone`).
  - Once a cell stays occupied for >= static_seconds without overlapping a person,
    it is learned as scenery and remembered for remember_seconds (even across brief occlusions).
  - Escape hatch (`held_by_person`): ANY detection whose center falls inside a detected
    `person` box is NEVER suppressed, even if held completely still while reading!
"""
import threading
import time
from typing import Dict, List, Optional, Tuple

DEFAULT_CELL_RATIO = 0.05
DEFAULT_STATIC_SECONDS = 2.5
DEFAULT_FORGET_SECONDS = 2.2
DEFAULT_REMEMBER_SECONDS = 60.0
DEFAULT_NEIGHBOURHOOD = 2
DEFAULT_SUPPRESS_LABELS = frozenset({"cell phone", "headphone"})


def _centre(box: List[float]) -> Tuple[float, float]:
    return ((box[0] + box[2]) * 0.5, (box[1] + box[3]) * 0.5)


def held_by_person(box: List[float], person_boxes: List[List[float]], margin: float = 0.0) -> bool:
    """Return True if `box`'s center lies inside any detected `person` box (never suppress!)."""
    cx, cy = _centre(box)
    for p in person_boxes:
        x1, y1, x2, y2 = p
        px = abs(x2 - x1) * margin
        py = abs(y2 - y1) * margin
        if (x1 - px) <= cx <= (x2 + px) and (y1 - py) <= cy <= (y2 + py):
            return True
    return False


class _SessionGrid:
    def __init__(
        self,
        cell_ratio: float = DEFAULT_CELL_RATIO,
        static_seconds: float = DEFAULT_STATIC_SECONDS,
        forget_seconds: float = DEFAULT_FORGET_SECONDS,
        remember_seconds: float = DEFAULT_REMEMBER_SECONDS,
        neighbourhood: int = DEFAULT_NEIGHBOURHOOD,
    ) -> None:
        self.cell_ratio = cell_ratio
        self.static_seconds = static_seconds
        self.forget_seconds = forget_seconds
        self.remember_seconds = remember_seconds
        self.neighbourhood = neighbourhood
        self._cells: Dict[Tuple[str, int, int], Dict[str, object]] = {}
        self.last_touch = time.time()

    def _key(self, label: str, box_norm: List[float]) -> Tuple[str, int, int]:
        cx, cy = _centre(box_norm)
        return (label, int(cx / self.cell_ratio), int(cy / self.cell_ratio))

    def _is_stale(self, cell: Dict[str, object], now: float) -> bool:
        limit = self.remember_seconds if cell["confirmed"] else self.forget_seconds
        return (now - float(cell["last"])) > limit

    def _mark(self, key: Tuple[str, int, int], now: float) -> None:
        cell = self._cells.get(key)
        if cell is None or self._is_stale(cell, now):
            cell = {"since": now, "last": now, "confirmed": False}
        else:
            cell["last"] = now
        if not cell["confirmed"] and (now - float(cell["since"])) >= self.static_seconds:
            cell["confirmed"] = True
        self._cells[key] = cell

    def _is_scenery(self, key: Tuple[str, int, int], now: float) -> bool:
        label, ix, iy = key
        for dx in range(-self.neighbourhood, self.neighbourhood + 1):
            for dy in range(-self.neighbourhood, self.neighbourhood + 1):
                c = self._cells.get((label, ix + dx, iy + dy))
                if c is not None and c["confirmed"] and not self._is_stale(c, now):
                    return True
        return False

    def filter(
        self,
        observations: List[Tuple[str, List[float]]],
        person_boxes_norm: List[List[float]],
        now: Optional[float] = None,
    ) -> List[bool]:
        """Return keep flags (True=keep, False=suppress as stationary background scenery)."""
        now = time.time() if now is None else now
        self.last_touch = now

        # Mark cells first (order-independent) ONLY for detections NOT overlapping a person
        for label, box_norm in observations:
            if label in DEFAULT_SUPPRESS_LABELS and not held_by_person(box_norm, person_boxes_norm):
                self._mark(self._key(label, box_norm), now)

        keep: List[bool] = []
        for label, box_norm in observations:
            if label not in DEFAULT_SUPPRESS_LABELS:
                keep.append(True)
            elif held_by_person(box_norm, person_boxes_norm):
                keep.append(True)  # Always report phones/headphones on or held by a person!
            else:
                keep.append(not self._is_scenery(self._key(label, box_norm), now))

        self._cells = {k: v for k, v in self._cells.items() if not self._is_stale(v, now)}
        return keep


class SessionStaticFilterPool:
    """Thread-safe pool of StaticRegionFilters keyed by session_key (e.g. '19:mobile')."""

    def __init__(self, max_sessions: int = 128, idle_ttl: float = 300.0) -> None:
        self._lock = threading.Lock()
        self._pool: Dict[str, _SessionGrid] = {}
        self._max_sessions = max_sessions
        self._idle_ttl = idle_ttl

    def filter(
        self,
        session_key: str,
        observations: List[Tuple[str, List[float]]],
        person_boxes_norm: List[List[float]],
        now: Optional[float] = None,
    ) -> List[bool]:
        if not session_key or not observations:
            return [True] * len(observations)
        now = time.time() if now is None else now
        with self._lock:
            grid = self._pool.get(session_key)
            if grid is None:
                if len(self._pool) >= self._max_sessions:
                    self._pool = {
                        k: g for k, g in self._pool.items() if (now - g.last_touch) < self._idle_ttl
                    }
                grid = _SessionGrid()
                self._pool[session_key] = grid
            return grid.filter(observations, person_boxes_norm, now=now)

    def clear(self, session_key: Optional[str] = None) -> None:
        with self._lock:
            if session_key:
                self._pool.pop(session_key, None)
            else:
                self._pool.clear()
