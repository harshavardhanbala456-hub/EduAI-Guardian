import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  History,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  Send,
  Sparkles,
  Square,
  TrendingUp,
  Volume2,
  VolumeX,
  MessageSquare,
} from 'lucide-react';
import { speakingAPI } from '../../services/apiService';
import { SpeakingReportView } from './SpeakingReportView';

interface SpeakingAssessmentModuleProps {
  courseId?: string | number;
  courseTitle?: string;
  compact?: boolean;
}

type Stage = 'welcome' | 'topics' | 'record' | 'followup' | 'processing' | 'report' | 'history';

const GREETING_TEXT =
  'Hello! Welcome to your AI Speaking Assessment. Today, we are going to improve your communication skills. What topic would you like to speak about?';

export const SpeakingAssessmentModule: React.FC<SpeakingAssessmentModuleProps> = ({
  courseId,
  courseTitle,
  compact = false,
}) => {
  const [stage, setStage] = useState<Stage>('welcome');
  const [topics, setTopics] = useState<any[]>([]);
  const [selectedTopic, setSelectedTopic] = useState<any>(null);
  const [customTopicText, setCustomTopicText] = useState('');
  const [difficulty, setDifficulty] = useState<'beginner' | 'intermediate' | 'advanced'>('intermediate');
  const [taskPrompt, setTaskPrompt] = useState('');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [isSpeakingTTS, setIsSpeakingTTS] = useState(false);

  // Voice topic picker
  const [listeningTopic, setListeningTopic] = useState(false);

  // Recording & Consent State
  const [consentGiven, setConsentGiven] = useState(false);
  const [micPermission, setMicPermission] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused' | 'stopped'>('idle');
  const [durationSec, setDurationSec] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');
  const [volumeBars, setVolumeBars] = useState<number[]>(Array(18).fill(8));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [speechApiSupported, setSpeechApiSupported] = useState(true);

  // Adaptive Follow-ups
  const [followUpQuestions, setFollowUpQuestions] = useState<string[]>([]);
  const [followUpIdx, setFollowUpIdx] = useState(0);
  const [followUpAnswer, setFollowUpAnswer] = useState('');
  const [followUpResponses, setFollowUpResponses] = useState<Array<{ question: string; answer: string }>>([]);
  const [loadingFollowUps, setLoadingFollowUps] = useState(false);
  const [recordingFollowUp, setRecordingFollowUp] = useState(false);

  // Results & History
  const [report, setReport] = useState<any>(null);
  const [historyData, setHistoryData] = useState<any>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [conversationLog, setConversationLog] = useState<Array<{ sender: 'ai' | 'student'; text: string }>>([
    { sender: 'ai', text: GREETING_TEXT },
  ]);

  // Media & Telemetry Refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordedBlobRef = useRef<Blob | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const recognitionRef = useRef<any>(null);
  const wordConfidencesRef = useRef<Array<{ word: string; confidence: number }>>([]);
  const pauseCountRef = useRef(0);
  const silenceSecondsRef = useRef(0);
  const inSilenceRef = useRef(false);
  const silenceStartRef = useRef<number>(0);
  const volSumRef = useRef(0);
  const volSamplesRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const recStateRef = useRef<'idle' | 'recording' | 'paused' | 'stopped'>('idle');
  const submissionKeyRef = useRef<string>('');

  useEffect(() => {
    recStateRef.current = recState;
  }, [recState]);

  const speakText = useCallback((text: string) => {
    if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 0.98;
      utter.pitch = 1.0;
      utter.onstart = () => setIsSpeakingTTS(true);
      utter.onend = () => setIsSpeakingTTS(false);
      utter.onerror = () => setIsSpeakingTTS(false);
      window.speechSynthesis.speak(utter);
    } catch {
      setIsSpeakingTTS(false);
    }
  }, [ttsEnabled]);

  useEffect(() => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    setSpeechApiSupported(Boolean(SpeechRec));

    speakingAPI.getTopics()
      .then((res) => setTopics(res.topics || []))
      .catch(() => {});

    return () => {
      cleanupAudio();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cleanupAudio = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch {}
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try { mediaRecorderRef.current.stop(); } catch {}
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((t) => t.stop());
      audioStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  };

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const data = await speakingAPI.getStudentHistory(courseId);
      setHistoryData(data);
    } catch {
      setHistoryData(null);
    } finally {
      setHistoryLoading(false);
    }
  }, [courseId]);

  const chooseTopic = (topicObj: any, customTitle?: string) => {
    const title = customTitle?.trim() || topicObj.title;
    const prompt =
      topicObj.id === 'custom_topic' && customTitle?.trim()
        ? `Please speak clearly about "${customTitle.trim()}". Share your main ideas, supporting examples, and personal perspective.`
        : topicObj.prompt;

    setSelectedTopic({ ...topicObj, title });
    setTaskPrompt(prompt);
    setErrorMsg(null);
    setTranscript('');
    setInterimText('');
    setDurationSec(0);
    setRecState('idle');
    setFollowUpResponses([]);
    setFollowUpQuestions(topicObj.follow_ups || []);
    recordedBlobRef.current = null;
    wordConfidencesRef.current = [];
    pauseCountRef.current = 0;
    silenceSecondsRef.current = 0;
    volSumRef.current = 0;
    volSamplesRef.current = 0;
    submissionKeyRef.current = `spk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    const intro = `Great choice! Your topic is ${title}. ${prompt} You can start whenever you are ready.`;
    setConversationLog([
      { sender: 'ai', text: GREETING_TEXT },
      { sender: 'student', text: `Topic selected: ${title}` },
      { sender: 'ai', text: intro },
    ]);
    speakText(intro);
    setStage('record');
  };

  // Speak preferred topic using voice recognition
  const handleSpeakTopic = () => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setErrorMsg('Voice topic detection is not supported in this browser. Please select or type a topic below.');
      setStage('topics');
      return;
    }
    setErrorMsg(null);
    setListeningTopic(true);
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event: any) => {
      const spoken = (event.results?.[0]?.[0]?.transcript || '').trim();
      setListeningTopic(false);
      if (spoken) {
        const matched = topics.find((t) => spoken.toLowerCase().includes(t.title.toLowerCase()));
        if (matched) {
          chooseTopic(matched);
        } else {
          chooseTopic(
            { id: 'custom_topic', title: spoken, category: 'Custom', follow_ups: [] },
            spoken
          );
        }
      }
    };
    rec.onerror = () => {
      setListeningTopic(false);
      setErrorMsg('Could not capture your spoken topic. Please check microphone permission or select from the list.');
    };
    rec.onend = () => setListeningTopic(false);
    try {
      rec.start();
    } catch {
      setListeningTopic(false);
    }
  };

  const startSpeechRecognition = (onFinalChunk: (text: string, conf: number | null) => void) => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return null;
    try {
      const rec = new SpeechRec();
      rec.lang = 'en-US';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event: any) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const text = (result[0]?.transcript || '').trim();
          const conf = typeof result[0]?.confidence === 'number' && result[0].confidence > 0 ? result[0].confidence : null;
          if (result.isFinal && text) {
            onFinalChunk(text, conf);
          } else {
            interim += `${text} `;
          }
        }
        setInterimText(interim.trim());
      };
      rec.onerror = () => {};
      rec.onend = () => {
        if (recStateRef.current === 'recording') {
          try { rec.start(); } catch {}
        }
      };
      rec.start();
      return rec;
    } catch {
      return null;
    }
  };

  const startRecording = async () => {
    if (!consentGiven) {
      setErrorMsg('Please grant explicit voice recording consent before starting.');
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicPermission('denied');
      setErrorMsg('Microphone recording requires HTTPS (or localhost) and a modern browser.');
      return;
    }
    setErrorMsg(null);
    audioChunksRef.current = [];
    recordedBlobRef.current = null;
    wordConfidencesRef.current = [];
    pauseCountRef.current = 0;
    silenceSecondsRef.current = 0;
    inSilenceRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      setMicPermission('granted');

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        recordedBlobRef.current = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      };
      recorder.start(500);

      // Audio Analyser for real waveform & silence/pause telemetry
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tickWave = () => {
        if (recStateRef.current === 'recording') {
          analyser.getByteFrequencyData(data);
          const bars = Array.from({ length: 18 }, (_, i) => {
            const raw = data[i % data.length] || 0;
            return Math.max(8, Math.round((raw / 255) * 100));
          });
          setVolumeBars(bars);
          const avg = data.reduce((a, b) => a + b, 0) / data.length;
          volSumRef.current += avg;
          volSamplesRef.current += 1;

          // Silence detection (> 1.4s below threshold counts as a pause)
          if (avg < 8) {
            if (!inSilenceRef.current) {
              inSilenceRef.current = true;
              silenceStartRef.current = Date.now();
            }
          } else if (inSilenceRef.current) {
            const elapsed = (Date.now() - silenceStartRef.current) / 1000;
            if (elapsed >= 1.4) {
              pauseCountRef.current += 1;
              silenceSecondsRef.current += elapsed;
            }
            inSilenceRef.current = false;
          }
        }
        animFrameRef.current = requestAnimationFrame(tickWave);
      };
      animFrameRef.current = requestAnimationFrame(tickWave);

      // Start Speech-to-Text
      recognitionRef.current = startSpeechRecognition((chunk, conf) => {
        setTranscript((prev) => `${prev} ${chunk}`.trim());
        if (conf !== null) {
          chunk.split(/\s+/).forEach((w) => {
            const clean = w.replace(/[^a-zA-Z']/g, '');
            if (clean) wordConfidencesRef.current.push({ word: clean, confidence: conf });
          });
        }
      });

      setRecState('recording');
      timerRef.current = window.setInterval(() => {
        if (recStateRef.current === 'recording') {
          setDurationSec((s) => s + 1);
        }
      }, 1000);
    } catch (err: any) {
      setMicPermission('denied');
      setErrorMsg(
        err?.name === 'NotAllowedError'
          ? 'Microphone permission denied. Please enable microphone access in your browser address bar and try again.'
          : err?.message || 'Unable to access microphone.'
      );
    }
  };

  const pauseRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.pause();
    }
    try { recognitionRef.current?.stop(); } catch {}
    setRecState('paused');
  };

  const resumeRecording = () => {
    if (mediaRecorderRef.current?.state === 'paused') {
      mediaRecorderRef.current.resume();
    }
    setRecState('recording');
    recognitionRef.current = startSpeechRecognition((chunk, conf) => {
      setTranscript((prev) => `${prev} ${chunk}`.trim());
      if (conf !== null) {
        chunk.split(/\s+/).forEach((w) => {
          const clean = w.replace(/[^a-zA-Z']/g, '');
          if (clean) wordConfidencesRef.current.push({ word: clean, confidence: conf });
        });
      }
    });
  };

  const stopRecordingForFollowUp = async () => {
    if (inSilenceRef.current) {
      const elapsed = (Date.now() - silenceStartRef.current) / 1000;
      if (elapsed >= 1.4) {
        pauseCountRef.current += 1;
        silenceSecondsRef.current += elapsed;
      }
      inSilenceRef.current = false;
    }
    setRecState('stopped');
    cleanupAudio();

    const finalText = `${transcript} ${interimText}`.trim();
    setTranscript(finalText);
    setInterimText('');

    if (finalText.split(/\s+/).filter(Boolean).length < 3) {
      setErrorMsg('Your response seems too short or empty. Please record at least a few full sentences before submitting.');
      setRecState('idle');
      return;
    }

    setConversationLog((prev) => [...prev, { sender: 'student', text: finalText }]);
    setLoadingFollowUps(true);
    try {
      const res = await speakingAPI.generateFollowUps(selectedTopic?.title || 'Custom Topic', difficulty, finalText);
      const qList = res.follow_up_questions || [];
      setFollowUpQuestions(qList);
      setFollowUpIdx(0);
      if (qList.length > 0) {
        speakText(`Thank you! Let me ask you a quick follow-up question: ${qList[0]}`);
        setStage('followup');
      } else {
        await submitFinalAssessment(finalText, []);
      }
    } catch {
      await submitFinalAssessment(finalText, []);
    } finally {
      setLoadingFollowUps(false);
    }
  };

  const handleRecordFollowUpVoice = () => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;
    setRecordingFollowUp(true);
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.onresult = (e: any) => {
      const spoken = (e.results?.[0]?.[0]?.transcript || '').trim();
      if (spoken) setFollowUpAnswer((prev) => `${prev} ${spoken}`.trim());
    };
    rec.onerror = () => setRecordingFollowUp(false);
    rec.onend = () => setRecordingFollowUp(false);
    try { rec.start(); } catch { setRecordingFollowUp(false); }
  };

  const handleNextFollowUp = async (skip: boolean = false) => {
    const nextResponses = [...followUpResponses];
    if (!skip && followUpAnswer.trim()) {
      nextResponses.push({
        question: followUpQuestions[followUpIdx],
        answer: followUpAnswer.trim(),
      });
    }
    setFollowUpResponses(nextResponses);
    setFollowUpAnswer('');

    if (followUpIdx + 1 < followUpQuestions.length) {
      const nextQ = followUpQuestions[followUpIdx + 1];
      setFollowUpIdx(followUpIdx + 1);
      speakText(nextQ);
    } else {
      await submitFinalAssessment(transcript, nextResponses);
    }
  };

  const submitFinalAssessment = async (
    mainTranscript: string,
    qa: Array<{ question: string; answer: string }>
  ) => {
    setStage('processing');
    setErrorMsg(null);
    try {
      const fd = new FormData();
      fd.append('consent_given', 'true');
      fd.append('topic', selectedTopic?.title || 'Custom Topic');
      fd.append('task_prompt', taskPrompt);
      fd.append('difficulty_level', difficulty);
      fd.append('transcript', mainTranscript);
      fd.append('language', 'en-US');
      fd.append('duration_seconds', String(Math.max(1, durationSec)));
      fd.append('pause_count', String(pauseCountRef.current));
      fd.append('total_silence_seconds', String(Number(silenceSecondsRef.current.toFixed(1))));
      if (volSamplesRef.current > 0) {
        fd.append('average_volume_level', String(Number((volSumRef.current / volSamplesRef.current).toFixed(2))));
      }
      fd.append('word_confidences', JSON.stringify(wordConfidencesRef.current));
      fd.append('follow_up_questions', JSON.stringify(followUpQuestions));
      fd.append('follow_up_responses', JSON.stringify(qa));
      fd.append('submission_key', submissionKeyRef.current || `spk-${Date.now()}`);
      if (courseId) fd.append('course_id', String(courseId));
      if (recordedBlobRef.current && recordedBlobRef.current.size > 0) {
        fd.append('audio', recordedBlobRef.current, 'speaking_assessment.webm');
      }

      const data = await speakingAPI.submitAssessment(fd);
      setReport(data);
      setStage('report');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Assessment evaluation failed. Please try again.');
      setStage('record');
    }
  };

  const handleDeleteReport = async (id: number) => {
    try {
      await speakingAPI.deleteAssessment(id);
      setReport(null);
      await loadHistory();
      setStage('history');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete recording.');
    }
  };

  const formatTimer = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  return (
    <div className={`space-y-5 font-sans ${compact ? '' : 'max-w-6xl mx-auto'}`}>
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#1C1B1A] text-white rounded-2xl px-5 py-3.5 border border-slate-800">
        <div className="flex items-center gap-3">
          <div className={`w-9 h-9 rounded-full bg-[#CED4B8] text-[#111217] flex items-center justify-center ${isSpeakingTTS || recState === 'recording' ? 'animate-pulse' : ''}`}>
            <Mic className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-black font-display tracking-tight">AI Voice Communication Trainer</p>
            <p className="text-[10px] text-slate-400 font-mono">
              {courseTitle ? `Course: ${courseTitle}` : 'Real-Time Speech Assessment'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              const next = !ttsEnabled;
              setTtsEnabled(next);
              if (!next && 'speechSynthesis' in window) window.speechSynthesis.cancel();
            }}
            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-[11px] font-bold flex items-center gap-1.5"
            title="Toggle AI Voice Output"
          >
            {ttsEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#CED4B8]" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
            {ttsEnabled ? 'Voice On' : 'Muted'}
          </button>
          <button
            onClick={() => {
              loadHistory();
              setStage('history');
            }}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 ${
              stage === 'history' ? 'bg-[#CED4B8] text-[#111217]' : 'bg-white/10 hover:bg-white/15 text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" /> History
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-bold text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* STEP 1: WELCOME / START CONVERSATION */}
      {stage === 'welcome' && (
        <div className="bg-white border border-slate-200 rounded-3xl p-7 md:p-10 text-center space-y-6">
          <div className="relative w-24 h-24 mx-auto">
            <div className="absolute inset-0 rounded-full bg-[#CED4B8]/30 animate-ping" />
            <div className="relative w-24 h-24 rounded-full bg-[#1C1B1A] text-[#CED4B8] flex items-center justify-center shadow-xl border-4 border-[#224228]/40">
              <Sparkles className="w-10 h-10" />
            </div>
          </div>

          <div className="max-w-xl mx-auto space-y-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-mono font-black uppercase tracking-widest text-slate-600">
              AI Speaking Assessment
            </span>
            <h2 className="text-2xl md:text-3xl font-black font-display text-slate-900">
              Practice Real Conversations with Your AI Coach
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed italic bg-slate-50 border border-slate-200 rounded-2xl p-4">
              “{GREETING_TEXT}”
            </p>
          </div>

          {/* Difficulty Selector */}
          <div className="flex items-center justify-center gap-2">
            {(['beginner', 'intermediate', 'advanced'] as const).map((lvl) => (
              <button
                key={lvl}
                onClick={() => setDifficulty(lvl)}
                className={`px-4 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wider font-mono border ${
                  difficulty === lvl
                    ? 'bg-slate-900 text-[#CED4B8] border-slate-900'
                    : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <button
              onClick={() => {
                speakText(GREETING_TEXT);
                handleSpeakTopic();
              }}
              disabled={listeningTopic}
              className="w-full sm:w-auto px-7 py-3.5 rounded-xl bg-[#CED4B8] hover:bg-[#BDC6A4] text-[#111217] font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 shadow-sm"
            >
              {listeningTopic ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
              {listeningTopic ? 'Listening for Topic...' : 'Speak Your Preferred Topic'}
            </button>
            <button
              onClick={() => setStage('topics')}
              className="w-full sm:w-auto px-7 py-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2"
            >
              <MessageSquare className="w-4 h-4 text-[#CED4B8]" />
              Select a Suggested Topic
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: TOPIC SELECTION */}
      {stage === 'topics' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <button
              onClick={() => setStage('welcome')}
              className="text-xs font-black text-slate-600 hover:text-slate-900 flex items-center gap-1"
            >
              <ArrowLeft className="w-4 h-4" /> Back
            </button>
            <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900">
              Choose Your Speaking Topic
            </h3>
            <span className="text-[10px] font-mono text-slate-400 uppercase">{difficulty} level</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {topics.map((topic) => (
              <button
                key={topic.id}
                onClick={() => {
                  if (topic.id === 'custom_topic') {
                    setSelectedTopic(topic);
                  } else {
                    chooseTopic(topic);
                  }
                }}
                className={`text-left p-4 rounded-2xl border transition-all hover:border-slate-900 hover:shadow-sm ${
                  selectedTopic?.id === topic.id
                    ? 'bg-[#EDF1E8] border-[#224228]'
                    : 'bg-white border-slate-200'
                }`}
              >
                <span className="text-[9px] font-mono font-black uppercase tracking-wider px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                  {topic.category}
                </span>
                <h4 className="text-sm font-black text-slate-900 mt-2">{topic.title}</h4>
                <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">{topic.prompt}</p>
              </button>
            ))}
          </div>

          {selectedTopic?.id === 'custom_topic' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={customTopicText}
                onChange={(e) => setCustomTopicText(e.target.value)}
                placeholder="Enter your custom speaking topic (e.g., Quantum Computing in Healthcare)..."
                className="flex-1 px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold focus:outline-none focus:border-slate-900"
              />
              <button
                disabled={!customTopicText.trim()}
                onClick={() => chooseTopic(selectedTopic, customTopicText)}
                className="px-6 py-2.5 rounded-xl bg-slate-900 text-[#CED4B8] text-xs font-black uppercase tracking-wider disabled:opacity-40"
              >
                Start Custom Topic
              </button>
            </div>
          )}
        </div>
      )}

      {/* STEP 3: AI CONVERSATION & RECORDING */}
      {stage === 'record' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Voice Recorder Studio */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-3xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <button
                  onClick={() => { cleanupAudio(); setStage('topics'); }}
                  className="text-[11px] font-bold text-slate-500 hover:text-slate-900 flex items-center gap-1 mb-2"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Change Topic
                </button>
                <h3 className="text-xl font-black font-display text-slate-900">{selectedTopic?.title}</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{taskPrompt}</p>
              </div>
              <span className={`px-2.5 py-1 rounded-full text-[10px] font-mono font-black uppercase shrink-0 ${
                micPermission === 'granted' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                micPermission === 'denied' ? 'bg-red-50 text-red-700 border border-red-200' :
                'bg-slate-100 text-slate-600'
              }`}>
                Mic: {micPermission === 'granted' ? 'Allowed' : micPermission === 'denied' ? 'Denied' : 'Ready'}
              </span>
            </div>

            {/* Consent Gate */}
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={consentGiven}
                onChange={(e) => setConsentGiven(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-slate-900 shrink-0"
              />
              <span>
                I consent to recording my voice and generating an AI communication assessment report. My recording is stored securely and accessible only to me and authorized faculty.
              </span>
            </label>

            {/* Live Waveform Visualizer */}
            <div className="bg-[#1C1B1A] rounded-2xl p-6 flex flex-col items-center justify-center gap-4 border border-slate-800">
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className={`w-2.5 h-2.5 rounded-full ${
                  recState === 'recording' ? 'bg-red-500 animate-pulse' :
                  recState === 'paused' ? 'bg-amber-400' : 'bg-slate-600'
                }`} />
                <span className="text-white font-bold uppercase tracking-wider">
                  {recState === 'recording' ? 'Recording Live' : recState === 'paused' ? 'Paused' : 'Ready to Record'}
                </span>
                <span className="text-[#CED4B8] font-black ml-2 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> {formatTimer(durationSec)}
                </span>
              </div>

              <div className="h-14 flex items-center justify-center gap-1.5 w-full">
                {volumeBars.map((h, i) => (
                  <div
                    key={i}
                    className={`w-1.5 rounded-full transition-all duration-100 ${
                      recState === 'recording' ? 'bg-[#CED4B8]' : 'bg-slate-700'
                    }`}
                    style={{ height: `${recState === 'recording' ? Math.max(8, (h / 100) * 52) : 8}px` }}
                  />
                ))}
              </div>
            </div>

            {/* Controls */}
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {recState === 'idle' || recState === 'stopped' ? (
                <button
                  onClick={startRecording}
                  disabled={!consentGiven}
                  className="px-6 py-3 rounded-xl bg-[#CED4B8] hover:bg-[#BDC6A4] text-[#111217] font-black text-xs uppercase tracking-widest disabled:opacity-40 flex items-center gap-2"
                >
                  <Mic className="w-4 h-4" /> Start Speaking
                </button>
              ) : (
                <>
                  {recState === 'recording' ? (
                    <button
                      onClick={pauseRecording}
                      className="px-5 py-3 rounded-xl bg-amber-100 border border-amber-300 text-amber-900 font-black text-xs uppercase tracking-wider flex items-center gap-2"
                    >
                      <Pause className="w-4 h-4" /> Pause Recording
                    </button>
                  ) : (
                    <button
                      onClick={resumeRecording}
                      className="px-5 py-3 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-900 font-black text-xs uppercase tracking-wider flex items-center gap-2"
                    >
                      <Play className="w-4 h-4" /> Resume Recording
                    </button>
                  )}
                  <button
                    onClick={stopRecordingForFollowUp}
                    disabled={loadingFollowUps}
                    className="px-6 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs uppercase tracking-widest flex items-center gap-2"
                  >
                    {loadingFollowUps ? <Loader2 className="w-4 h-4 animate-spin text-[#CED4B8]" /> : <Square className="w-4 h-4 text-[#CED4B8]" />}
                    Stop & Submit
                  </button>
                </>
              )}
            </div>

            {!speechApiSupported && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                Live Speech-to-Text API is unavailable in this browser. Your audio will still be recorded — you can paste or type your transcript below for NLP scoring.
              </p>
            )}
          </div>

          {/* Live Transcript & Conversation Panel */}
          <div className="lg:col-span-5 flex flex-col gap-4">
            <div className="bg-white border border-slate-200 rounded-3xl p-5 flex-1 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black font-mono uppercase tracking-wider text-slate-900">
                  Live Speech Transcript
                </h4>
                <span className="text-[10px] font-mono text-slate-400">
                  {transcript.split(/\s+/).filter(Boolean).length} words
                </span>
              </div>
              <textarea
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                rows={7}
                placeholder="Start speaking and your live transcription will appear here automatically..."
                className="w-full flex-1 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 leading-relaxed focus:outline-none focus:border-slate-900 resize-none"
              />
              {interimText && (
                <p className="text-[11px] text-slate-400 italic">Listening: {interimText}…</p>
              )}
              {recState === 'idle' && transcript.trim().split(/\s+/).length >= 3 && (
                <button
                  onClick={stopRecordingForFollowUp}
                  className="py-2 rounded-xl bg-slate-900 text-[#CED4B8] text-xs font-black uppercase tracking-wider"
                >
                  Continue with This Transcript
                </button>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 max-h-40 overflow-y-auto">
              <p className="text-[10px] font-mono font-black uppercase text-slate-400">Conversation History</p>
              {conversationLog.slice(-3).map((m, i) => (
                <div key={i} className={`text-[11px] rounded-lg px-2.5 py-1.5 ${
                  m.sender === 'ai' ? 'bg-slate-100 text-slate-800' : 'bg-[#EDF1E8] text-slate-900 font-semibold'
                }`}>
                  <strong className="uppercase font-mono text-[9px] mr-1.5">{m.sender === 'ai' ? 'AI' : 'You'}:</strong>
                  {m.text}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* STEP 4: ADAPTIVE FOLLOW-UP QUESTIONS */}
      {stage === 'followup' && (
        <div className="bg-white border border-slate-200 rounded-3xl p-6 md:p-8 max-w-2xl mx-auto space-y-5">
          <div className="flex items-center justify-between">
            <span className="px-3 py-1 rounded-full bg-slate-900 text-[#CED4B8] text-[10px] font-mono font-black uppercase">
              Follow-Up Question {followUpIdx + 1} of {followUpQuestions.length}
            </span>
            <button
              onClick={() => submitFinalAssessment(transcript, followUpResponses)}
              className="text-xs font-bold text-slate-500 hover:text-slate-900 underline"
            >
              Skip & Generate Report
            </button>
          </div>

          <h3 className="text-lg font-black font-display text-slate-900 leading-snug">
            {followUpQuestions[followUpIdx]}
          </h3>

          <textarea
            value={followUpAnswer}
            onChange={(e) => setFollowUpAnswer(e.target.value)}
            rows={4}
            placeholder="Type or click Speak Answer to respond to this follow-up question..."
            className="w-full p-3.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-slate-900"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              onClick={handleRecordFollowUpVoice}
              disabled={recordingFollowUp || !speechApiSupported}
              className="px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold flex items-center gap-2 disabled:opacity-40"
            >
              {recordingFollowUp ? <MicOff className="w-4 h-4 text-red-500 animate-pulse" /> : <Mic className="w-4 h-4" />}
              {recordingFollowUp ? 'Listening...' : 'Speak Answer'}
            </button>
            <div className="flex gap-2">
              <button
                onClick={() => handleNextFollowUp(true)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                Skip Question
              </button>
              <button
                onClick={() => handleNextFollowUp(false)}
                className="px-5 py-2.5 rounded-xl bg-slate-900 text-[#CED4B8] text-xs font-black uppercase tracking-wider flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                {followUpIdx + 1 < followUpQuestions.length ? 'Next Question' : 'Generate AI Report'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PROCESSING */}
      {stage === 'processing' && (
        <div className="bg-white border border-slate-200 rounded-3xl p-12 text-center space-y-4">
          <Loader2 className="w-12 h-12 text-slate-900 animate-spin mx-auto" />
          <h3 className="text-xl font-black font-display text-slate-900">Analyzing Your Speech & Communication</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Evaluating grammar accuracy, vocabulary diversity, fluency, pause patterns, topic relevance, content quality, and communication effectiveness…
          </p>
        </div>
      )}

      {/* REPORT */}
      {stage === 'report' && report && (
        <SpeakingReportView
          assessment={report}
          onPracticeAgain={() => {
            setReport(null);
            setStage('topics');
          }}
          onDelete={handleDeleteReport}
        />
      )}

      {/* PERFORMANCE HISTORY & PROGRESS TREND */}
      {stage === 'history' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <button
              onClick={() => setStage('welcome')}
              className="text-xs font-black text-slate-600 hover:text-slate-900 flex items-center gap-1"
            >
              <ArrowLeft className="w-4 h-4" /> New Assessment
            </button>
            <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-emerald-600" /> My Speaking Progress
            </h3>
          </div>

          {historyLoading ? (
            <div className="py-16 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto" /></div>
          ) : !historyData || historyData.total_assessments === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center text-xs text-slate-500 space-y-3">
              <p className="font-bold text-slate-800">No speaking assessments completed yet.</p>
              <button
                onClick={() => setStage('topics')}
                className="px-5 py-2.5 rounded-xl bg-slate-900 text-[#CED4B8] text-xs font-black uppercase"
              >
                Start First Assessment
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <p className="text-[10px] font-mono font-bold uppercase text-slate-400">Completed Assessments</p>
                  <p className="text-3xl font-black text-slate-900 mt-1">{historyData.total_assessments}</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <p className="text-[10px] font-mono font-bold uppercase text-slate-400">Average Score</p>
                  <p className="text-3xl font-black text-emerald-600 mt-1">{historyData.average_score}</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <p className="text-[10px] font-mono font-bold uppercase text-slate-400">Best Score</p>
                  <p className="text-3xl font-black text-indigo-600 mt-1">{historyData.best_score}</p>
                </div>
              </div>

              {/* Trend Chart */}
              {(historyData.trend || []).length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <p className="text-xs font-black uppercase font-mono text-slate-500">Score Trend Over Time</p>
                  <div className="flex items-end gap-2 h-36 px-2">
                    {historyData.trend.map((pt: any) => (
                      <div key={pt.id} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                        <span className="text-[10px] font-mono font-black text-slate-700">{Math.round(pt.score)}</span>
                        <div className="w-full max-w-[36px] bg-slate-100 rounded-t-lg overflow-hidden h-24 flex items-end">
                          <div className="w-full bg-slate-900 rounded-t-lg" style={{ height: `${Math.max(8, pt.score)}%` }} />
                        </div>
                        <span className="text-[9px] font-mono text-slate-400 truncate w-full text-center">{pt.date}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Past Assessments List */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100">
                {(historyData.recent || []).map((item: any) => (
                  <div key={item.id} className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50">
                    <div className="min-w-0">
                      <p className="text-sm font-black text-slate-900 truncate">{item.topic}</p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {new Date(item.created_at).toLocaleDateString()} • {item.word_count} words • {item.assessment_level}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-lg font-black text-slate-900 font-display">{Math.round(item.overall_score || 0)}</span>
                      <button
                        onClick={async () => {
                          const detail = await speakingAPI.getAssessment(item.id);
                          setReport(detail);
                          setStage('report');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#CED4B8] text-[10px] font-black uppercase"
                      >
                        View Report
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
