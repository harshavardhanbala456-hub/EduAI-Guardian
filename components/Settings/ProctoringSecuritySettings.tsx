import React, { useEffect, useState } from 'react';
import { Camera, Laptop, ShieldCheck, Trash2, UserCheck, Plus, CheckCircle2, AlertTriangle } from 'lucide-react';
import { proctoringAPI } from '../../services/apiService';
import { useAuth } from '../../services/authContext';
import { AuthImage, clearAuthImageCache } from '../Proctoring/AuthImage';
import { FaceIdModal } from '../Proctoring/FaceIdModal';
import {
  clearStoredDeviceToken,
  getDeviceMetadata,
  getStoredDeviceToken,
  storeDeviceToken,
} from '../../services/deviceService';

export const ProctoringSecuritySettings: React.FC = () => {
  const { refreshUser } = useAuth();
  const [devices, setDevices] = useState<any[]>([]);
  const [faceEnrolled, setFaceEnrolled] = useState<any>(null);
  const [faceModalOpen, setFaceModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    try {
      const [devRes, faceRes] = await Promise.all([
        proctoringAPI.listDevices().catch(() => []),
        proctoringAPI.getFaceIdentityStatus().catch(() => ({ enrolled: false })),
      ]);
      const list = Array.isArray(devRes) ? devRes : (devRes?.results || []);
      setDevices(list);
      setFaceEnrolled(faceRes?.enrolled ? faceRes.identity : null);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleRegisterLaptop = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const meta = getDeviceMetadata();
      const res = await proctoringAPI.registerDevice(meta);
      storeDeviceToken(res.device_token, res.device);
      setMessage(`Authorized device registered: ${res.device?.device_name}`);
      await load();
    } catch (err: any) {
      setMessage(err?.message || 'Failed to register device.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (id: number) => {
    setBusy(true);
    try {
      await proctoringAPI.revokeDevice(id);
      if (getStoredDeviceToken()) {
        clearStoredDeviceToken();
      }
      setMessage('Device access revoked.');
      await load();
    } catch (err: any) {
      setMessage(err?.message || 'Failed to revoke device.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteFace = async () => {
    setBusy(true);
    try {
      await proctoringAPI.deleteFaceIdentity();
      clearAuthImageCache('student-reference');
      setFaceEnrolled(null);
      await refreshUser();
      setMessage('Encrypted facial identity securely deleted.');
    } catch (err: any) {
      setMessage(err?.message || 'Failed to delete facial identity.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 md:p-8 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-600" /> Exam Proctoring Devices & Biometric Privacy
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Manage authorized examination laptops (SHA-256 hashed tokens) and your encrypted facial identity data.
          </p>
        </div>
        <button
          onClick={handleRegisterLaptop}
          disabled={busy}
          className="px-3.5 py-2 rounded-xl bg-slate-900 text-[#CED4B8] text-xs font-black flex items-center gap-1.5 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" /> Authorize This Laptop
        </button>
      </div>

      {message && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-bold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {/* Registered Devices */}
      <div className="space-y-2">
        <p className="text-xs font-black uppercase tracking-wider text-slate-500 font-mono">
          Registered Examination Devices ({devices.filter((d) => d.is_active).length} active)
        </p>
        {devices.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-4 text-xs text-slate-500">
            No laptop registered yet. Register this laptop before starting a proctored exam.
          </div>
        ) : (
          <div className="space-y-2">
            {devices.map((d) => (
              <div key={d.id} className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <div className="flex items-center gap-3 min-w-0">
                  <Laptop className={`w-5 h-5 shrink-0 ${d.is_active ? 'text-emerald-600' : 'text-slate-400'}`} />
                  <div className="min-w-0">
                    <p className="text-xs font-black text-slate-900 truncate">{d.device_name}</p>
                    <p className="text-[10px] font-mono text-slate-500">
                      Token: {d.token_prefix}... • {d.device_label} • {d.is_active ? 'Active' : 'Revoked'}
                    </p>
                  </div>
                </div>
                {d.is_active && (
                  <button
                    onClick={() => handleRevoke(d.id)}
                    disabled={busy}
                    className="px-2.5 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-[10px] font-bold flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" /> Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Biometric Face Identity */}
      <div className="border-t border-qg-line pt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          {faceEnrolled?.reference_image_url ? (
            <div className="w-12 h-12 rounded-full overflow-hidden border border-qg-line-strong shrink-0 bg-qg-mutedSurface">
              <AuthImage
                src={faceEnrolled.reference_image_url}
                alt="Registered Face ID"
                className="w-full h-full object-cover"
                fallback={
                  <div className="w-full h-full flex items-center justify-center text-qg-mint-ink">
                    <UserCheck className="w-5 h-5" />
                  </div>
                }
              />
            </div>
          ) : (
            <div className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 border ${faceEnrolled ? 'bg-qg-mint-tint border-qg-mint-soft text-qg-mint-ink' : 'bg-qg-amber-tint border-qg-amber-soft text-qg-amber-ink'}`}>
              {faceEnrolled ? <UserCheck className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-semibold text-qg-ink">Face ID</p>
            <p className="text-xs text-qg-muted mt-0.5">
              {faceEnrolled
                ? 'Active and encrypted for exam verification.'
                : 'Not registered yet. Required before starting proctored exams.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setFaceModalOpen(true)}
            disabled={busy}
            className="px-3.5 py-2 rounded-[10px] bg-qg-forest text-white hover:opacity-95 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" /> {faceEnrolled ? 'Update Face ID' : 'Register Face ID'}
          </button>
          {faceEnrolled && (
            <button
              type="button"
              onClick={handleDeleteFace}
              disabled={busy}
              className="px-3 py-2 rounded-[10px] border border-qg-peach-soft bg-qg-peach-tint text-qg-peach-ink text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Remove
            </button>
          )}
        </div>
      </div>

      <FaceIdModal
        open={faceModalOpen}
        isUpdate={Boolean(faceEnrolled)}
        allowSkip
        onClose={() => setFaceModalOpen(false)}
        onSuccess={async () => {
          setMessage('Face ID saved securely.');
          await load();
        }}
      />
    </section>
  );
};
