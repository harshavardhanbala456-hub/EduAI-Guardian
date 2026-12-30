import os
import sys

from django.apps import AppConfig


class ProctoringConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'exam_proctor_backend.apps.proctoring'

    def ready(self):
        # Auto-start the local LAN HTTPS proxy (:3443) in the active runserver worker
        # so mobile QR links work immediately even before hitting verification_status/.
        if 'runserver' in sys.argv and os.environ.get('RUN_MAIN') == 'true':
            try:
                import socket
                with socket.create_connection(('127.0.0.1', 3000), timeout=0.15):
                    local_frontend_up = True
            except OSError:
                local_frontend_up = False
            if local_frontend_up:
                try:
                    from .lan_https_proxy import DEFAULT_HTTPS_PORT, ensure_lan_https_proxy
                    from .views import _detect_lan_ip

                    lan_ip = _detect_lan_ip()
                    if lan_ip:
                        ensure_lan_https_proxy(lan_ip=lan_ip, frontend_port=3000, https_port=DEFAULT_HTTPS_PORT)
                except Exception:
                    pass
