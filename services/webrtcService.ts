/**
 * WebRTC Peer Connection Helper for Dual-Camera Streaming.
 * Mobile camera creates an SDP Offer and streams live video to the Laptop exam session.
 * Uses STUN (plus optional TURN from env) and authenticated signaling relay on Django.
 */

export function getIceConfiguration(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ];

  const metaEnv = (typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined) || {};
  const procEnv = typeof process !== 'undefined' ? process.env : undefined;
  const turnUrl = metaEnv.VITE_TURN_URL || procEnv?.VITE_TURN_URL;
  const turnUser = metaEnv.VITE_TURN_USERNAME || procEnv?.VITE_TURN_USERNAME;
  const turnCred = metaEnv.VITE_TURN_CREDENTIAL || procEnv?.VITE_TURN_CREDENTIAL;
  if (turnUrl) {
    iceServers.push({
      urls: turnUrl,
      username: turnUser,
      credential: turnCred,
    });
  }
  return { iceServers };
}

export interface SignalPayload {
  id?: number;
  sender_role?: 'laptop' | 'mobile' | 'faculty';
  signal_type: 'offer' | 'answer' | 'ice' | 'control' | 'reset';
  payload: any;
}

export type SignalSender = (signal: Omit<SignalPayload, 'id' | 'sender_role'>) => Promise<any>;
export type SignalPoller = () => Promise<{ messages: SignalPayload[] }>;

/**
 * Mobile sender peer: pushes local mobile MediaStream to the laptop session.
 */
export function createMobileWebRTCSender(opts: {
  stream: MediaStream;
  sendSignal: SignalSender;
  pollSignals: SignalPoller;
  onStateChange?: (state: RTCPeerConnectionState) => void;
}) {
  let pc: RTCPeerConnection | null = null;
  let pollTimer: number | null = null;
  let closed = false;
  let pendingCandidates: RTCIceCandidateInit[] = [];

  const cleanupPeer = () => {
    if (pc) {
      try { pc.close(); } catch {}
      pc = null;
    }
    pendingCandidates = [];
  };

  const startOffer = async () => {
    if (closed) return;
    cleanupPeer();
    pc = new RTCPeerConnection(getIceConfiguration());

    opts.stream.getTracks().forEach((track) => {
      pc!.addTrack(track, opts.stream);
    });

    pc.onicecandidate = (e) => {
      if (e.candidate && !closed) {
        opts.sendSignal({
          signal_type: 'ice',
          payload: e.candidate.toJSON(),
        }).catch(() => {});
      }
    };

    pc.onconnectionstatechange = () => {
      if (!pc) return;
      const state = pc.connectionState;
      if (opts.onStateChange) {
        opts.onStateChange(state);
      }
      if (state === 'failed' && !closed) {
        window.setTimeout(() => {
          if (!closed && pc?.connectionState === 'failed') {
            startOffer().catch(() => {});
          }
        }, 2500);
      }
    };

    const offer = await pc.createOffer({ offerToReceiveVideo: false, offerToReceiveAudio: false });
    await pc.setLocalDescription(offer);
    await opts.sendSignal({
      signal_type: 'offer',
      payload: { type: offer.type, sdp: offer.sdp },
    });
  };

  const poll = async () => {
    if (closed) return;
    try {
      const res = await opts.pollSignals();
      for (const msg of res.messages || []) {
        if (msg.signal_type === 'reset') {
          await startOffer();
        } else if (msg.signal_type === 'answer' && pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
          for (const c of pendingCandidates) {
            await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
          pendingCandidates = [];
        } else if (msg.signal_type === 'ice') {
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
          } else {
            pendingCandidates.push(msg.payload);
          }
        }
      }
    } catch {
      // transient network interruption; retry next tick
    }
    if (!closed) {
      pollTimer = window.setTimeout(poll, 900);
    }
  };

  startOffer().catch(() => {});
  pollTimer = window.setTimeout(poll, 900);

  return {
    reconnect: () => startOffer().catch(() => {}),
    close: () => {
      closed = true;
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      cleanupPeer();
    },
  };
}

/**
 * Laptop receiver peer: receives live remote mobile MediaStream via WebRTC.
 */
export function createLaptopWebRTCReceiver(opts: {
  sendSignal: SignalSender;
  pollSignals: SignalPoller;
  onRemoteStream: (stream: MediaStream) => void;
  onStateChange?: (state: RTCPeerConnectionState) => void;
}) {
  let pc: RTCPeerConnection | null = null;
  let pollTimer: number | null = null;
  let closed = false;
  let pendingCandidates: RTCIceCandidateInit[] = [];

  const ensurePeer = () => {
    if (pc) {
      try { pc.close(); } catch {}
    }
    pendingCandidates = [];
    pc = new RTCPeerConnection(getIceConfiguration());

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        opts.onRemoteStream(event.streams[0]);
      } else {
        const s = new MediaStream([event.track]);
        opts.onRemoteStream(s);
      }
    };

    pc.onicecandidate = (e) => {
      if (e.candidate && !closed) {
        opts.sendSignal({
          signal_type: 'ice',
          payload: e.candidate.toJSON(),
        }).catch(() => {});
      }
    };

    pc.onconnectionstatechange = () => {
      if (!pc) return;
      const state = pc.connectionState;
      if (opts.onStateChange) {
        opts.onStateChange(state);
      }
      if (state === 'failed' && !closed) {
        window.setTimeout(() => {
          if (!closed && pc?.connectionState === 'failed') {
            opts.sendSignal({ signal_type: 'reset', payload: {} }).catch(() => {});
          }
        }, 2500);
      }
    };

    return pc;
  };

  const poll = async () => {
    if (closed) return;
    try {
      const res = await opts.pollSignals();
      for (const msg of res.messages || []) {
        if (msg.signal_type === 'offer') {
          const peer = ensurePeer();
          await peer.setRemoteDescription(new RTCSessionDescription(msg.payload));
          for (const c of pendingCandidates) {
            await peer.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
          pendingCandidates = [];
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          await opts.sendSignal({
            signal_type: 'answer',
            payload: { type: answer.type, sdp: answer.sdp },
          });
        } else if (msg.signal_type === 'ice') {
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
          } else {
            pendingCandidates.push(msg.payload);
          }
        }
      }
    } catch {
      // retry next tick
    }
    if (!closed) {
      pollTimer = window.setTimeout(poll, 900);
    }
  };

  // Ask paired phone to send a fresh offer if already waiting
  opts.sendSignal({ signal_type: 'reset', payload: {} }).catch(() => {});
  pollTimer = window.setTimeout(poll, 900);

  return {
    requestReconnect: () => {
      opts.sendSignal({ signal_type: 'reset', payload: {} }).catch(() => {});
    },
    close: () => {
      closed = true;
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      if (pc) {
        try { pc.close(); } catch {}
        pc = null;
      }
    },
  };
}
