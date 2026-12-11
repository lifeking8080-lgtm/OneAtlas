"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import ModelCard from "@/components/ModelCard";

type ModelCardData = {
  slug: string;
  name: string;
  description: string;
  category: string;
  contextWindow: number | null;
  inputPrice: number | null;
  outputPrice: number | null;
  isSample: boolean;
  company: { name: string };
  capabilities: { name: string }[];
};

type RecommendationItem = {
  slug: string;
  reason: string;
  tradeoff?: string;
  model: ModelCardData;
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  recommendations?: RecommendationItem[];
};

type SpeechRecognitionResultLike = {
  0?: { transcript?: string };
};

type SpeechRecognitionEventLike = {
  results: ArrayLike<SpeechRecognitionResultLike>;
};

type SpeechRecognitionInstance = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

export default function AdvisorChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [readAloud, setReadAloud] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    setSpeechSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    setTtsSupported("speechSynthesis" in window);

    return () => {
      recognitionRef.current?.stop();
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  function speakText(text: string) {
    if (!ttsSupported || !readAloud || typeof window === "undefined") return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-IN";
    window.speechSynthesis.speak(utterance);
  }

  function toggleSpeak() {
    if (!speechSupported || loading) return;

    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) return;

    setError(null);
    const recognition = new SpeechRec();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() ?? "";
      if (transcript) {
        setInput((prev: string) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => {
      setListening(false);
      setError("Could not capture voice input. Please try again or type your message.");
    };
    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = input.trim();
    if (trimmed.length < 2 || loading) return;

    setError(null);
    const history = messages.slice(-10).map((m: ChatMessage) => ({
      role: m.role,
      content: m.content,
    }));

    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: trimmed,
    };

    setMessages((prev: ChatMessage[]) => [...prev, userMessage].slice(-10));
    setInput("");
    setLoading(true);

    try {
      const res = await fetch("/api/advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed, history }),
      });

      const data = (await res.json()) as {
        reply?: string;
        recommendations?: RecommendationItem[];
        error?: string;
      };

      if (!res.ok || !data.reply) {
        setError(data.error || "Unable to get a recommendation right now.");
        return;
      }

      const assistantMessage: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        content: data.reply,
        recommendations: data.recommendations ?? [],
      };

      setMessages((prev: ChatMessage[]) => [...prev, assistantMessage].slice(-10));
      speakText(data.reply);
    } catch {
      setError("Network error while contacting the AI Advisor. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card flex min-h-[360px] flex-col gap-4 p-4">
        {messages.length === 0 ? (
          <div className="my-auto py-10 text-center text-sm text-slate-400">
            Tell me what you want to build—for example, a low-cost support chatbot, a long-document analyzer, or a multimodal coding assistant.
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((msg: ChatMessage) => (
              <div
                key={msg.id}
                className={`flex flex-col gap-3 ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-2xl rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "bg-violet text-ink font-medium"
                      : "border border-line bg-ink/80 text-slate-100"
                  }`}
                >
                  {msg.content}
                </div>

                {msg.recommendations && msg.recommendations.length > 0 && (
                  <div className="grid w-full gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {msg.recommendations.map((rec: RecommendationItem) => (
                      <div key={rec.slug} className="flex flex-col gap-2">
                        <ModelCard m={rec.model} />
                        <div className="card space-y-1 p-3 text-xs text-slate-300">
                          <p>
                            <span className="font-semibold text-violet">Why: </span>
                            {rec.reason}
                          </p>
                          {rec.tradeoff && (
                            <p className="text-slate-400">
                              <span className="font-semibold text-slate-300">Tradeoff: </span>
                              {rec.tradeoff}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {loading && (
          <div className="text-xs text-slate-400">Checking the OneAtlas catalogue…</div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="card space-y-3 p-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            minLength={2}
            maxLength={1000}
            placeholder="Describe your project, budget, or required capabilities…"
            aria-label="Project description"
            className="input flex-1"
            disabled={loading}
          />
          <div className="flex gap-2">
            {speechSupported && (
              <button
                type="button"
                onClick={toggleSpeak}
                disabled={loading}
                className="rounded-lg border border-line bg-ink px-4 py-2 text-sm font-semibold text-slate-200 transition-colors hover:border-violet hover:text-white disabled:opacity-50"
              >
                {listening ? "Stop" : "Speak"}
              </button>
            )}
            <button
              type="submit"
              disabled={loading || input.trim().length < 2}
              className="btn disabled:opacity-50"
            >
              {loading ? "Thinking…" : "Send"}
            </button>
          </div>
        </div>

        {ttsSupported && (
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={readAloud}
              onChange={(e) => {
                const checked = e.target.checked;
                setReadAloud(checked);
                if (!checked && "speechSynthesis" in window) {
                  window.speechSynthesis.cancel();
                }
              }}
            />
            Read replies aloud
          </label>
        )}
      </form>
    </div>
  );
}
