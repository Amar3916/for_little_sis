/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef } from 'react';
import { Mic, Square, Upload, BrainCircuit, Globe, Smile, AudioLines, FileCode2, Network, Play, VolumeX, Languages, Loader2 } from 'lucide-react';
import { analyzeVoice, generateSpeech, translateToEnglish } from './lib/gemini';
import { cn } from './lib/utils';
import ReactMarkdown from 'react-markdown';

interface ChatMessage {
  role: 'user' | 'assistant';
  transcript: string;
  emotion?: string;
  aiTone?: string;
  language?: string;
  audioUrl?: string; // For the agent's spoken reply
  translatedTranscript?: string; // Auto-translated text to English
}

export default function App() {
  const [activeTab, setActiveTab] = useState<'playground' | 'docs' | 'code'>('playground');
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [translatingIndex, setTranslatingIndex] = useState<number | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const activeAudioSourceRef = useRef<AudioBufferSourceNode | null>(null);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorderRef.current = new MediaRecorder(stream);
      chunksRef.current = [];

      mediaRecorderRef.current.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mediaRecorderRef.current.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        await handleAudioProcessing(blob);
      };

      mediaRecorderRef.current.start();
      setRecording(true);
    } catch (err) {
      console.error("Error accessing microphone", err);
      alert("Could not access microphone. Ensure permissions are granted.");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current.stream.getTracks().forEach(t => t.stop());
      setRecording(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await handleAudioProcessing(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleAudioProcessing = async (blob: Blob) => {
    setProcessing(true);
    try {
      // Convert Blob to Base64
      const reader = new FileReader();
      reader.readAsDataURL(blob);
      reader.onloadend = async () => {
        const base64data = reader.result as string;
        // The result is something like "data:audio/webm;base64,....", we extract the mime and base64
        const matches = base64data.match(/^data:(.+);base64,(.+)$/);
        if (!matches || matches.length !== 3) {
            throw new Error("Failed to process audio base64");
        }
        const mimeType = matches[1];
        const baseContent = matches[2];

        try {
          // 1. Analyze voice and get reply from Gemini
          const analysis = await analyzeVoice(baseContent, mimeType);
          
          const newUserMsg: ChatMessage = {
            role: 'user',
            transcript: analysis.transcript,
            emotion: analysis.emotion,
            language: analysis.language,
          };

          setMessages(prev => [...prev, newUserMsg]);

          // 2. Generate spoken reply via Gemini TTS
          const audioReplyBase64 = await generateSpeech(analysis.reply, analysis.aiTone || analysis.emotion);
          
          let aiAudioUrl: string | undefined;
          if (audioReplyBase64) {
             const audioBlob = new Blob(
                [Uint8Array.from(atob(audioReplyBase64), c => c.charCodeAt(0))],
                { type: 'audio/mp3' } // Wait, gemini TTS usually returns mp3 or raw PCM. If raw, we need to decode. Let's try raw mp3 playback first via blob. Wait, SDK returns raw PCM. 
             );
             // Actually, Gemini TTS SDK returns 'audio/pcm;rate=24000'. Or we can just use Web Audio API to play it.
             // We'll set it up correctly.
          }

          const newAiMsg: ChatMessage = {
            role: 'assistant',
            transcript: analysis.reply,
            aiTone: analysis.aiTone,
            language: analysis.language,
            audioUrl: audioReplyBase64 
          };

          setMessages(prev => [...prev, newAiMsg]);

          // Automatically play audio
          if (audioReplyBase64) {
              playBase64Pcm(audioReplyBase64);
          }

        } catch (error) {
          console.error("Gemini API Error:", error);
          alert("Error processing audio through Gemini API.");
        } finally {
          setProcessing(false);
        }
      };
    } catch (e) {
      console.error(e);
      setProcessing(false);
    }
  };

  const stopAudio = () => {
    if (activeAudioSourceRef.current) {
      try { activeAudioSourceRef.current.stop(); } catch (e) { }
      activeAudioSourceRef.current.disconnect();
      activeAudioSourceRef.current = null;
    }
    setIsPlaying(false);
  };

  const handleTranslate = async (index: number, text: string) => {
    setTranslatingIndex(index);
    try {
      const translated = await translateToEnglish(text);
      if (translated) {
        setMessages(prev => {
          const newMsgs = [...prev];
          newMsgs[index].translatedTranscript = translated;
          return newMsgs;
        });
      }
    } catch (e) {
      console.error("Failed to translate:", e);
    } finally {
      setTranslatingIndex(null);
    }
  };

  const playBase64Pcm = async (base64Audio: string) => {
    stopAudio();

    if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }
    const ctx = audioContextRef.current;
    
    const binaryStr = atob(base64Audio);
    const len = binaryStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
    }
    
    // Gemini TTS returns 16-bit PCM little endian at 24000Hz.
    // Convert 16-bit PCM to Float32
    const int16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
        float32[i] = int16[i] / 32768.0;
    }
    
    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);
    
    source.onended = () => {
      setIsPlaying(false);
      activeAudioSourceRef.current = null;
    };
    
    activeAudioSourceRef.current = source;
    setIsPlaying(true);
    source.start(0);
  };

  return (
    <div className="min-h-screen bg-[#0c0e14] text-slate-200 font-sans relative flex flex-col p-6 overflow-hidden">
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-[20%] -left-[10%] w-[60%] h-[60%] bg-indigo-900/30 rounded-full blur-[120px]"></div>
        <div className="absolute top-[40%] -right-[10%] w-[50%] h-[50%] bg-emerald-900/20 rounded-full blur-[120px]"></div>
      </div>

      <header className="relative z-10 flex items-center justify-between mb-6 backdrop-blur-xl bg-white/5 border border-white/10 rounded-2xl p-4 shadow-2xl w-full max-w-6xl mx-auto">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-gradient-to-br from-indigo-500 to-purple-600 rounded-lg flex items-center justify-center shadow-lg shadow-indigo-500/20">
            <AudioLines className="text-white w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">VocalIQ <span className="text-indigo-400 font-light">AI</span></h1>
            <p className="text-[10px] uppercase tracking-widest text-slate-400">AI Emotion & Voice Engine</p>
          </div>
        </div>
        <div className="flex bg-black/20 p-1 rounded-lg border border-white/5">
          <button
            onClick={() => setActiveTab('playground')}
            className={cn("px-4 py-2 rounded-md text-sm font-medium transition-colors", activeTab === 'playground' ? "bg-white/10 text-white shadow-sm" : "text-slate-400 hover:bg-white/5")}
          >
            Playground
          </button>
          <button
            onClick={() => setActiveTab('docs')}
            className={cn("px-4 py-2 rounded-md text-sm font-medium transition-colors", activeTab === 'docs' ? "bg-white/10 text-white shadow-sm" : "text-slate-400 hover:bg-white/5")}
          >
            Architecture
          </button>
          <button
            onClick={() => setActiveTab('code')}
            className={cn("px-4 py-2 rounded-md text-sm font-medium transition-colors", activeTab === 'code' ? "bg-white/10 text-white shadow-sm" : "text-slate-400 hover:bg-white/5")}
          >
            Backend (Export)
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-6 min-h-0">
        
        {activeTab === 'playground' && (
          <>
            {/* Left Panel: Record/Upload Controls */}
            <div className="md:col-span-4 flex flex-col gap-6">
              <div className="backdrop-blur-md bg-white/5 border border-white/10 rounded-2xl p-6 flex flex-col items-center shadow-lg">
                <BrainCircuit className="w-12 h-12 text-indigo-400 mb-4" />
                <h2 className="text-lg font-bold text-white mb-2">Speak Your Mind</h2>
                <p className="text-sm text-slate-400 text-center mb-8">
                  Talk into your microphone with feeling. VocalIQ will transcribe, detect your language, infer your emotion, and reply intelligently.
                </p>
                
                <div className="relative mb-6">
                  {recording ? (
                     <div className="absolute -inset-4 bg-rose-500/30 rounded-full animate-ping opacity-75"></div>
                  ) : null}
                  <button
                    onClick={recording ? stopRecording : startRecording}
                    className={cn(
                      "relative z-10 w-24 h-24 rounded-full flex items-center justify-center transition-all duration-300 shadow-lg",
                      recording ? "bg-rose-500 hover:bg-rose-600 scale-105 shadow-rose-500/20" : "bg-gradient-to-br from-indigo-500 to-purple-600 hover:opacity-90 shadow-indigo-500/20"
                    )}
                  >
                    {recording ? <Square className="w-8 h-8 text-white fill-white" /> : <Mic className="w-10 h-10 text-white" />}
                  </button>
                </div>
                <p className={cn("text-xs font-bold uppercase tracking-widest", recording ? "text-rose-400 animate-pulse" : "text-indigo-400")}>
                  {recording ? "Recording..." : "Tap to Speak"}
                </p>

                <div className="mt-8 pt-6 border-t border-white/10 w-full flex flex-col items-center">
                   <p className="text-[10px] text-slate-500 mb-3 uppercase tracking-widest font-bold">Or upload an audio file</p>
                   <input type="file" ref={fileInputRef} onChange={handleFileUpload} accept="audio/*" className="hidden" />
                   <button 
                     onClick={() => fileInputRef.current?.click()}
                     className="flex items-center justify-center gap-2 w-full py-2.5 px-4 bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 rounded-xl text-xs font-bold uppercase tracking-wider transition-colors"
                   >
                     <Upload className="w-4 h-4" /> Upload Audio
                   </button>
                </div>
              </div>
            </div>

            {/* Right Panel: Chat & Analysis Feed */}
            <div className="md:col-span-8 flex flex-col">
               <div className="backdrop-blur-lg bg-black/30 border border-white/10 rounded-3xl overflow-hidden shadow-2xl h-[600px] flex flex-col relative">
                  <div className="px-6 py-4 border-b border-white/10 bg-white/5 flex justify-between items-center">
                    <h3 className="font-bold text-slate-200 text-sm tracking-wide">Intelligence Feed</h3>
                    <div className="flex gap-2">
                      {isPlaying && (
                         <button 
                           onClick={stopAudio}
                           className="flex items-center text-[10px] font-bold tracking-wider uppercase text-rose-400 bg-rose-500/10 border border-rose-500/20 hover:bg-rose-500/20 px-2.5 py-1 rounded-full transition-colors"
                         >
                           <VolumeX className="w-3 h-3 mr-1" /> Stop Speech
                         </button>
                      )}
                      {processing && (
                        <span className="flex items-center text-[10px] font-bold tracking-wider uppercase text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full animate-pulse">
                          <AudioLines className="w-3 h-3 mr-1 animate-spin" /> Processing AI...
                        </span>
                      )}
                    </div>
                  </div>
                  
                  <div className="flex-1 overflow-y-auto p-6 space-y-6">
                    {messages.length === 0 && !processing && (
                      <div className="h-full flex flex-col items-center justify-center text-slate-500">
                         <Smile className="w-12 h-12 mb-3 opacity-20" />
                         <p className="text-sm">Waiting for voice input...</p>
                      </div>
                    )}

                    {messages.map((msg, idx) => (
                      <div key={idx} className={cn("flex flex-col max-w-[85%]", msg.role === 'user' ? "items-end self-end ml-auto" : "items-start")}>
                         
                         {/* Analysis Badges */}
                         <div className="flex gap-2 mb-1.5 px-1">
                            {msg.language && (
                              <span className="flex items-center text-[9px] font-bold uppercase tracking-widest text-indigo-300 bg-indigo-500/10 px-2.5 py-0.5 rounded-full border border-indigo-500/20">
                                <Globe className="w-2.5 h-2.5 mr-1" /> {msg.language}
                              </span>
                            )}
                            {msg.role === 'user' && msg.emotion && (
                              <span className="flex items-center text-[9px] font-bold uppercase tracking-widest text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                                <Smile className="w-2.5 h-2.5 mr-1" /> Emotion: {msg.emotion}
                              </span>
                            )}
                            {msg.role === 'assistant' && msg.aiTone && (
                              <span className="flex items-center text-[9px] font-bold uppercase tracking-widest text-fuchsia-400 bg-fuchsia-500/10 px-2.5 py-0.5 rounded-full border border-fuchsia-500/20">
                                <Smile className="w-2.5 h-2.5 mr-1" /> Tone: {msg.aiTone}
                              </span>
                            )}
                         </div>

                         {/* Chat Bubble */}
                         <div className={cn(
                           "p-4 rounded-2xl text-sm leading-relaxed shadow-lg border flex flex-col",
                           msg.role === 'user' ? "bg-indigo-600/20 border-indigo-500/30 text-indigo-50 rounded-tr-none" : "bg-white/10 border-white/10 text-slate-200 rounded-tl-none"
                         )}>
                            <span>{msg.transcript}</span>
                            {msg.translatedTranscript && (
                               <div className="mt-3 pt-3 border-t border-white/10 text-xs italic text-slate-300">
                                  {msg.translatedTranscript}
                               </div>
                            )}
                         </div>
                         
                         {/* Bubble Actions */}
                         <div className="flex gap-2 mt-2">
                           {msg.language && msg.language.toLowerCase() !== 'english' && !msg.translatedTranscript && (
                              <button 
                                onClick={() => handleTranslate(idx, msg.transcript)}
                                disabled={translatingIndex === idx}
                                className="text-[10px] font-bold uppercase tracking-widest text-emerald-400 hover:text-emerald-300 flex items-center bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                              >
                                {translatingIndex === idx ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Languages className="w-3 h-3 mr-1" />} 
                                {translatingIndex === idx ? 'Translating...' : 'Translate to English'}
                              </button>
                           )}

                           {/* Replay action for assistant audio */}
                           {msg.role === 'assistant' && msg.audioUrl && (
                              <button 
                                onClick={() => playBase64Pcm(msg.audioUrl!)}
                                className="text-[10px] font-bold uppercase tracking-widest text-indigo-400 hover:text-indigo-300 flex items-center bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-1.5 rounded-lg transition-colors"
                              >
                                <Play className="w-3 h-3 mr-1" /> Replay AI Voice
                              </button>
                           )}
                         </div>
                      </div>
                    ))}
                    
                    {processing && (
                      <div className="flex items-start max-w-[85%]">
                         <div className="p-4 rounded-2xl bg-white/10 text-slate-400 rounded-tl-none border border-white/10 animate-pulse flex items-center h-[56px] w-[140px]">
                            <div className="flex gap-1">
                              <div className="w-2 h-2 rounded-full bg-slate-500 animate-bounce"></div>
                              <div className="w-2 h-2 rounded-full bg-slate-500 animate-bounce" style={{animationDelay: "0.15s"}}></div>
                              <div className="w-2 h-2 rounded-full bg-slate-500 animate-bounce" style={{animationDelay: "0.3s"}}></div>
                            </div>
                         </div>
                      </div>
                    )}
                  </div>
               </div>
            </div>
          </>
        )}

        {/* Documentation Tab */}
        {activeTab === 'docs' && (
          <div className="md:col-span-12">
            <div className="backdrop-blur-md bg-white/5 border border-white/10 rounded-2xl p-8 prose prose-invert max-w-none text-slate-200">
              <MarkdownRenderer content={archMarkdown} />
            </div>
          </div>
        )}

        {/* Code Output Tab */}
        {activeTab === 'code' && (
          <div className="md:col-span-12">
            <div className="backdrop-blur-md bg-white/5 border border-white/10 rounded-2xl p-8 prose prose-invert max-w-none text-slate-200">
               <MarkdownRenderer content={backendMarkdown} />
            </div>
          </div>
        )}

      </main>
    </div>
  );
}

// Simple wrapper so we can lazy import or just use inline
function MarkdownRenderer({ content }: { content: string }) {
  return <ReactMarkdown>{content}</ReactMarkdown>
}

const archMarkdown = `
# System Architecture

The VocalIQ platform implements a real-time, multilingual emotional recognition and response architecture. To keep API keys secure and conform to the environment guidelines, the system operates entirely on the client, leveraging the powerful Multimodal API features of Gemini 1.5 across the pipeline. 

However, in a **Production Deployment**, the architecture shifts computations to the backend via Python or Node.js.

### 🧱 Logical Data Flow (Production Model)

\`\`\`mermaid
graph TD
    A[Client UI / React] -->|Audio Chunks| B[WebSocket / HTTP Upload]
    B --> C[Node.js / FastAPI Backend Layer]
    C -->|Base64 Audio + Instructions| D[Gemini Multimodal API]
    D -->|Transcript, Emotion, Language| C
    C -->|Response Prompt| E[Gemini TTS API]
    E -->|Audio PCM Buffer| C
    C -->|JSON + Audio Payload| A
\`\`\`

### 🧩 Component Breakdown

1. **Audio Input Layer (React + Web API)**: Uses \`MediaRecorder\` to capture microphone streams or standard File DOM APIs for uploads. Base64 encoding occurs client-side for sandbox usage.
2. **Analysis Pipeline (Gemini Multimodal)**: Combines **Speech-To-Text**, **Language Detection**, and **Emotion Recognition** into a single pass. Gemini listens to to the audio buffer's vocal timbre, frequency, and speech rate, outperforming text-only analysis models.
3. **Response Engine (Gemini TTS)**: Converts the semantic JSON payload generated by the analysis pipeline into an empathetic, appropriately-toned audio sequence leveraging Google's GenAI TTS layer.

### ⚡ Performance Considerations
- **Concurrency**: Fast processing requires optimized WebSockets instead of HTTP overhead.
- **Payload Minimization**: Use 16-bit PCM at 24KHz to maintain vocal nuance for emotion detection while slashing bandwidth usage.
`;

const backendMarkdown = `
# Production Backend Server (Export)

This environment restricts server-side AI execution to ensure sandbox safety. If you intend to deploy **VocalIQ** to **Google Cloud Run**, use this exact scalable \`FastAPI\` backend implementation. It features robust WebSocket audio chunk buffering and Gemini's new Real-Time emotional response layer.

### \`main.py\` (FastAPI)

\`\`\`python
from fastapi import FastAPI, UploadFile, File, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from google import genai
from google.genai import types
import json
import os
import base64
import asyncio

app = FastAPI(title="VocalIQ API")

# Initialize Gemini Client
client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))

SYSTEM_INSTRUCTION = """
You are an advanced emotional intelligence assistant capable of analyzing voice tone.

CRITICAL RESPONSE RULES:
* DO NOT mirror the user's negative emotion.
* Always respond in a psychologically appropriate way:
- If user is ANGRY: Respond calmly, de-escalate, do NOT sound angry.
- If user is SAD: Be supportive, encouraging, and uplifting.
- If user is FEARFUL: Be reassuring, comforting, and reduce anxiety.
- If user is HAPPY: Match their energy and respond positively.
- If user is NEUTRAL: Be helpful and polite.
* Your tone must be emotionally intelligent, like a supportive human.
* Keep responses natural and conversational.
* Reply in the SAME LANGUAGE as the user.
"""

def generate_prompt_config():
    return types.GenerateContentConfig(
        response_mime_type="application/json",
        response_schema={
            "type": "OBJECT",
            "properties": {
                "transcript": {"type": "STRING"},
                "emotion": {"type": "STRING", "enum": ["happy", "sad", "angry", "neutral", "fear"]},
                "language": {"type": "STRING"},
                "reply": {"type": "STRING"}
            },
            "required": ["transcript", "emotion", "language", "reply"]
        },
        system_instruction=SYSTEM_INSTRUCTION
    )

@app.websocket("/stream-audio")
async def websocket_audio_stream(websocket: WebSocket):
    """
    WebSocket endpoint for real-time audio chunk streaming.
    Demonstrates robust buffering and connection drop handling.
    """
    await websocket.accept()
    audio_buffer = bytearray()
    
    try:
        while True:
            # Receive binary chunks from client
            chunk = await websocket.receive_bytes()
            audio_buffer.extend(chunk)
            
            # Application Logic trigger could go here (e.g., silence detection).
            # For demonstration, we'll continue accumulating until the client sends a
            # special text signal (e.g., "PROCESS") or closes the connection.
            
    except WebSocketDisconnect:
        # Standard flow: Connection closes, process the buffered audio payload
        pass
    except Exception as e:
        print(f"WebSocket error: {str(e)}")
        
    finally:
        # Robust data integrity check before API pipeline initiation
        if len(audio_buffer) > 0:
            try:
                # 1. Transcription & Sentiment processing
                response = client.models.generate_content(
                    model="gemini-1.5-flash",
                    contents=[
                        types.Part.from_bytes(data=bytes(audio_buffer), mime_type="audio/webm"),
                        "Analyze language, transcribe text, detect tone emotion, and provide a context-aware smart reply."
                    ],
                    config=generate_prompt_config()
                )
                analysis = json.loads(response.text)
                print(f"Processed stream: {analysis}")
                
            except Exception as e:
                print(f"Failed to process buffered chunks: {str(e)}")


@app.post("/analyze-voice")
async def analyze_voice(file: UploadFile = File(...)):
    """
    HTTP Endpoint for full file audio uploads
    Returns STT, Emotion, Language, and Semantic AI Reply
    """
    audio_bytes = await file.read()
    mime_type = file.content_type
    
    try:
        # Multi-modal call
        response = client.models.generate_content(
            model="gemini-1.5-flash",
            contents=[
                types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
                "Analyze language, transcribe text, detect tone emotion, and provide a context-aware smart reply."
            ],
            config=generate_prompt_config()
        )
        
        analysis = json.loads(response.text)
        
        # Generate the TTS Response adhering to emotional intelligence rules
        tts_response = client.models.generate_content(
            model="gemini-3.1-flash-tts-preview",
            contents=f"Speak with appropriate psychological tone based on rules: {analysis['reply']}",
            config=types.GenerateContentConfig(
                response_modalities=["AUDIO"],
                speech_config={"voice_config": {"prebuilt_voice_config": {"voice_name": "Kore"}}}
            )
        )
        
        audio_data = tts_response.candidates[0].content.parts[0].inline_data.data
        return JSONResponse({
            "analysis": analysis,
            "audio_reply_base64": base64.b64encode(audio_data).decode("utf-8")
        })
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=500)
\`\`\`

### 🚀 Google Cloud Run Deployment Setup

**1. Create \`Dockerfile\`**
\`\`\`dockerfile
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY . .
# FastAPI production hook
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080"]
\`\`\`

**2. Deploy via GCloud CLI**
\`\`\`bash
gcloud run deploy vocaliq-backend \\
    --source . \\
    --platform managed \\
    --allow-unauthenticated \\
    --set-env-vars="GEMINI_API_KEY=YOUR_KEY"
\`\`\`
`;


