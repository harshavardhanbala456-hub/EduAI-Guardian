import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Lightbulb,
  BookOpenText,
  HelpCircle,
  Languages,
  Send,
  Loader2,
  MessageSquare,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Wand2,
  BookMarked,
} from 'lucide-react';
import { smartNotesAPI } from '../../services/apiService';
import { ChatMsg, SmartNote } from './types';

interface InteractiveAIPanelProps {
  note: SmartNote;
  languages: string[];
  focusedTopic: string;
  onFocusedTopicChange: (val: string) => void;
  onNoteTranslated: (note: SmartNote) => void;
}

export const InteractiveAIPanel: React.FC<InteractiveAIPanelProps> = ({
  note,
  languages,
  focusedTopic,
  onFocusedTopicChange,
  onNoteTranslated,
}) => {
  const [selectedLanguage, setSelectedLanguage] = useState(languages.includes('Hindi') ? 'Hindi' : languages[0] || 'Hindi');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionResult, setActionResult] = useState<any | null>(null);

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    smartNotesAPI.getChatHistory(note.document)
      .then((res) => { if (active) setMessages(res.messages || []); })
      .catch(() => { if (active) setMessages([]); });
    return () => { active = false; };
  }, [note.document]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, chatLoading]);

  const triggerAction = async (action: string, applyTranslation = false) => {
    setActionError(null);
    setActionLoading(action);
    try {
      const res = await smartNotesAPI.runAction(note.id, {
        action,
        topic: focusedTopic.trim(),
        language: selectedLanguage,
        apply_translation: applyTranslation,
      });
      setActionResult(res);
      if (applyTranslation && res.saved_note) {
        onNoteTranslated(res.saved_note);
      }
    } catch (err: any) {
      setActionError(err?.message || 'AI action failed. Please check backend configuration.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleSendChat = async () => {
    const q = chatInput.trim();
    if (!q || chatLoading) return;
    setChatError(null);
    setChatInput('');
    setChatLoading(true);
    try {
      const res = await smartNotesAPI.sendChatMessage(note.document, q);
      setMessages((prev) => [...prev, res.user_message, res.assistant_message]);
    } catch (err: any) {
      setChatError(err?.message || 'Failed to get answer from AI assistant.');
      setChatInput(q);
    } finally {
      setChatLoading(false);
    }
  };

  const handleClearChat = async () => {
    await smartNotesAPI.clearChat(note.document).catch(() => null);
    setMessages([]);
  };

  const actionButtons = [
    { id: 'simplify', label: 'Simplify Topic', icon: <Wand2 className="w-3.5 h-3.5" /> },
    { id: 'detail', label: 'Explain in Detail', icon: <BookOpenText className="w-3.5 h-3.5" /> },
    { id: 'example', label: 'Give an Example', icon: <Lightbulb className="w-3.5 h-3.5" /> },
    { id: 'more_questions', label: 'More Questions', icon: <HelpCircle className="w-3.5 h-3.5" /> },
    { id: 'difficult_words', label: 'Difficult Words', icon: <BookMarked className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
      {/* Interactive AI Actions Card */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/70">
          <p className="text-[10px] font-mono font-black uppercase tracking-[0.2em] text-slate-400">Interactive Study Tools</p>
          <h3 className="text-base font-extrabold font-display text-slate-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-charcoal" /> AI Study Actions
          </h3>
        </div>

        <div className="p-5 space-y-4 flex-1">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Optional Topic / Section Focus
            </label>
            <input
              type="text"
              value={focusedTopic}
              onChange={(e) => onFocusedTopicChange(e.target.value)}
              placeholder="Leave blank for entire notes, or enter a topic..."
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:bg-white focus:border-slate-900"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {actionButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                disabled={actionLoading !== null}
                onClick={() => triggerAction(btn.id)}
                className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 hover:bg-charcoal hover:text-primary hover:border-slate-900 text-xs font-bold text-slate-800 flex items-center gap-1.5 transition-all disabled:opacity-50"
              >
                {actionLoading === btn.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : btn.icon}
                {btn.label}
              </button>
            ))}
          </div>

          {/* Translate Notes Control */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700 shrink-0">
              <Languages className="w-4 h-4 text-indigo-600" />
              Translate Notes:
            </div>
            <select
              value={selectedLanguage}
              onChange={(e) => setSelectedLanguage(e.target.value)}
              className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:outline-none focus:border-slate-900"
            >
              {languages.map((lang) => (
                <option key={lang} value={lang}>{lang}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={actionLoading !== null}
              onClick={() => triggerAction('translate', true)}
              className="px-4 py-2 rounded-lg bg-charcoal text-primary text-xs font-bold hover:bg-slate-800 disabled:opacity-50 flex items-center justify-center gap-1.5 shrink-0"
            >
              {actionLoading === 'translate' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
              Translate
            </button>
          </div>

          {actionError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{actionError}</span>
            </div>
          )}

          {/* Action Result Box */}
          {actionResult && (
            <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3 max-h-96 overflow-y-auto custom-scrollbar">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-900">{actionResult.title}</h4>
                <button
                  type="button"
                  onClick={() => setActionResult(null)}
                  className="text-[11px] font-bold text-slate-400 hover:text-slate-800"
                >
                  Clear
                </button>
              </div>

              {actionResult.content && (
                <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {actionResult.content}
                </div>
              )}

              {actionResult.questions && (
                <div className="space-y-3 text-xs">
                  {(actionResult.questions.short_answer || []).map((qa: any, i: number) => (
                    <div key={`sa-${i}`} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <p className="font-bold text-slate-900">Short Q{i + 1}: {qa.question}</p>
                      <p className="text-slate-700 mt-1">A: {qa.answer}</p>
                    </div>
                  ))}
                  {(actionResult.questions.long_answer || []).map((qa: any, i: number) => (
                    <div key={`la-${i}`} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <p className="font-bold text-slate-900">Long Q{i + 1}: {qa.question}</p>
                      <p className="text-slate-700 mt-1">A: {qa.answer}</p>
                    </div>
                  ))}
                </div>
              )}

              {Array.isArray(actionResult.glossary) && (
                <div className="space-y-2">
                  {actionResult.glossary.map((g: any, i: number) => (
                    <div key={i} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      <p className="font-black text-slate-900">{g.term}</p>
                      <p className="text-slate-700 mt-0.5">{g.simple_meaning}</p>
                      {g.context_from_notes && (
                        <p className="text-slate-500 italic mt-1">In notes: {g.context_from_notes}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {actionResult.action === 'translate' && actionResult.language && (
                <p className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Notes translated to {actionResult.language} and saved to your note viewer above!
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Document-Grounded AI Chat Assistant */}
      <div className="bg-charcoal text-white border-2 border-slate-900 rounded-2xl overflow-hidden flex flex-col h-[500px]">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-mono font-black uppercase tracking-[0.2em] text-primary">
              Strictly Grounded
            </p>
            <h3 className="text-base font-extrabold font-display flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-primary" /> Ask Your Document
            </h3>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="p-2 text-slate-400 hover:text-rose-400 hover:bg-white/5 rounded-lg transition-colors"
              title="Clear chat history"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-3">
          {messages.length === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-2 text-slate-400">
              <Sparkles className="w-7 h-7 text-primary/70" />
              <p className="text-sm font-bold text-white">Ask any question about "{note.title}"</p>
              <p className="text-xs leading-relaxed">
                Answers come strictly from the uploaded document. If something isn't covered in your material, I'll tell you clearly instead of guessing.
              </p>
            </div>
          )}

          {messages.map((msg) => (
            <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-primary text-charcoal font-semibold rounded-br-sm'
                    : 'bg-slate-800/90 border border-slate-700 text-slate-100 rounded-bl-sm'
                }`}
              >
                {msg.role === 'assistant' && (
                  <div className="mb-1 flex items-center gap-1.5 text-[10px] font-mono font-bold">
                    {msg.found_in_document ? (
                      <span className="text-primary flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> From uploaded material
                      </span>
                    ) : (
                      <span className="text-amber-400 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Not found in material
                      </span>
                    )}
                  </div>
                )}
                {msg.content}
              </div>
            </div>
          ))}

          {chatLoading && (
            <div className="flex justify-start">
              <div className="bg-slate-800 border border-slate-700 rounded-2xl px-4 py-2.5 text-xs text-slate-300 flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                Searching uploaded material...
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {chatError && (
          <div className="px-4 py-2 bg-rose-500/20 border-t border-rose-500/40 text-rose-200 text-[11px]">
            {chatError}
          </div>
        )}

        <div className="p-3 border-t border-slate-800 bg-slate-900/60 flex items-center gap-2">
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSendChat()}
            disabled={chatLoading}
            placeholder="Ask a question based on this document..."
            className="flex-1 px-3.5 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-none focus:border-primary"
          />
          <button
            type="button"
            onClick={handleSendChat}
            disabled={chatLoading || !chatInput.trim()}
            className="px-4 py-2.5 rounded-xl bg-primary text-charcoal font-bold text-xs hover:bg-primary-dark disabled:opacity-40 flex items-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
