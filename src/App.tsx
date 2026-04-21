/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef } from 'react';
import { Mic, Square, Upload, BrainCircuit, Globe, Smile, AudioLines, FileCode2, Network, Play, VolumeX, Languages, Loader2, Gauge } from 'lucide-react';
import { analyzeVoice, generateSpeech, translateToEnglish } from './lib/gemini';
import { CustomVoiceML, EMOTIONS, extractFeaturesFromBlob } from './lib/ml';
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
  const [activeTab, setActiveTab] = useState<'playground' | 'docs' | 'ml' | 'code'>('playground');
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  
  const [mlTrainedState, setMlTrainedState] = useState(false);
  const [mlTraining, setMlTraining] = useState(false);
  const [mlLoss, setMlLoss] = useState(0);
  const [mlRecordedCounts, setMlRecordedCounts] = useState<number[]>(EMOTIONS.map(() => 0));
  const [mlActiveEmotionConfig, setMlActiveEmotionConfig] = useState<number | null>(null);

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
          // Check if custom ML model is trained and active!
          let detectedEmotionPrediction: string | undefined;
          if (CustomVoiceML.isTrained) {
              const features = await extractFeaturesFromBlob(blob);
              const predEmotion = await CustomVoiceML.predict(features);
              if (predEmotion) detectedEmotionPrediction = predEmotion;
          }

          // 1. Analyze voice and get reply from Gemini
          const analysis = await analyzeVoice(baseContent, mimeType, detectedEmotionPrediction);
          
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

  const recordSampleForEmotion = async (emotionIndex: number) => {
    if (mlActiveEmotionConfig !== null) return;
    setMlActiveEmotionConfig(emotionIndex);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];

      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = async () => {
         const blob = new Blob(chunks, { type: 'audio/webm' });
         const features = await extractFeaturesFromBlob(blob);
         CustomVoiceML.addExample(features, emotionIndex);
         setMlRecordedCounts(CustomVoiceML.getExampleCounts());
         setMlActiveEmotionConfig(null);
      };

      recorder.start();
      // Record for exactly 1.5 seconds per sample
      setTimeout(() => {
          if (recorder.state === 'recording') {
              recorder.stop();
              stream.getTracks().forEach(t => t.stop());
          }
      }, 1500);

    } catch (e) {
      console.error(e);
      setMlActiveEmotionConfig(null);
    }
  };

  const trainCustomMlModel = async () => {
     setMlTraining(true);
     setMlTrainedState(false);
     try {
       await CustomVoiceML.train((epoch, loss) => {
           setMlLoss(loss);
       });
       setMlTrainedState(true);
     } catch (e) {
       alert("Failed to train. Record at least one sample.");
     } finally {
       setMlTraining(false);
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
            onClick={() => setActiveTab('ml')}
            className={cn("px-4 py-2 rounded-md text-sm font-medium transition-colors", activeTab === 'ml' ? "bg-white/10 text-emerald-400 shadow-sm" : "text-slate-400 hover:bg-white/5")}
          >
            Custom ML (Train)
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

                {mlTrainedState && (
                    <div className="w-full mb-6 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl flex items-center justify-center gap-2">
                        <Gauge className="w-4 h-4 text-emerald-400" />
                        <span className="text-xs font-bold text-emerald-400 uppercase tracking-widest">Custom ML Active</span>
                    </div>
                )}
                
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

        {/* ML Training Tab */}
        {activeTab === 'ml' && (
          <div className="md:col-span-12">
            <div className="backdrop-blur-md bg-white/5 border border-white/10 rounded-2xl p-8 max-w-none text-slate-200 grid grid-cols-1 md:grid-cols-2 gap-8">
               
               <div className="flex flex-col">
                  <div className="flex items-center gap-3 mb-6">
                    <Gauge className="w-8 h-8 text-emerald-400" />
                    <h2 className="text-2xl font-bold">Custom ML Engine</h2>
                  </div>
                  <p className="text-sm text-slate-400 leading-relaxed mb-6">
                    Instead of relying on Gemini, you can physically train a local Neural Network array inside your browser right now using TensorFlow.js! 
                    Hold a button to record a 1.5s voice sample expressing that emotion. Record a few samples per class, then hit Train. 
                    <br/><br/>
                    <em>Don't want to record? Load my synthetic acoustic baseline dataset!</em>
                  </p>

                  <div className="mb-6 flex">
                     <button
                       onClick={() => {
                          CustomVoiceML.loadBaselineDataset();
                          setMlRecordedCounts(CustomVoiceML.getExampleCounts());
                          trainCustomMlModel();
                       }}
                       disabled={mlTraining}
                       className="w-full bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold py-3 rounded-xl shadow-sm disabled:opacity-50 transition-all flex justify-center items-center text-sm"
                     >
                       ⚡ Auto-Train with Baseline Synthetic Dataset (Ready to Go)
                     </button>
                  </div>

                  <div className="space-y-4 mb-8">
                     {EMOTIONS.map((emotion, idx) => (
                       <div key={emotion} className="flex items-center justify-between bg-white/5 border border-white/10 p-3 rounded-xl hover:bg-white/10 transition-colors">
                          <div className="flex items-center gap-3">
                             <div className={cn("w-2 h-2 rounded-full", mlRecordedCounts[idx] > 0 ? "bg-emerald-400" : "bg-slate-600")}></div>
                             <span className="capitalize font-medium text-slate-200">{emotion}</span>
                          </div>
                          <div className="flex items-center gap-3">
                             <span className="text-xs text-slate-500 font-mono text-right w-16">{mlRecordedCounts[idx]} samples</span>
                             <button
                               onClick={() => recordSampleForEmotion(idx)}
                               disabled={mlActiveEmotionConfig !== null}
                               className={cn(
                                 "px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition-all",
                                 mlActiveEmotionConfig === idx ? "bg-rose-500 text-white animate-pulse" : "bg-indigo-500/20 text-indigo-400 hover:bg-indigo-500/30",
                                 mlActiveEmotionConfig !== null && mlActiveEmotionConfig !== idx ? "opacity-50 cursor-not-allowed" : ""
                               )}
                             >
                               {mlActiveEmotionConfig === idx ? "Recording..." : "Record"}
                             </button>
                          </div>
                       </div>
                     ))}
                  </div>

                  <div className="flex items-center gap-4 border-t border-white/10 pt-6">
                     <button
                       onClick={trainCustomMlModel}
                       disabled={mlTraining || mlRecordedCounts.reduce((a, b) => a + b, 0) < 2}
                       className="flex-1 bg-gradient-to-r from-emerald-500 to-teal-500 hover:opacity-90 text-white font-bold py-3 rounded-xl shadow-lg disabled:opacity-50 disabled:grayscale transition-all flex justify-center items-center"
                     >
                       {mlTraining ? <><Loader2 className="w-5 h-5 mr-2 animate-spin" /> Training Model...</> : "Train Neural Network"}
                     </button>
                     {mlTrainedState && (
                         <div className="px-4 py-3 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-xl text-sm font-bold uppercase tracking-wider">
                            Model Trained & Active
                         </div>
                     )}
                  </div>
                  {mlTraining && (
                      <div className="mt-4 flex flex-col gap-2">
                         <div className="text-xs text-slate-400 flex justify-between"><span>Training Epochs...</span> <span>Loss: {mlLoss.toFixed(4)}</span></div>
                         <div className="h-1 bg-white/10 rounded-full overflow-hidden">
                            <div className="h-full bg-emerald-400 animate-pulse w-full"></div>
                         </div>
                      </div>
                  )}

               </div>

               <div className="bg-black/30 border border-white/5 rounded-xl p-6 prose prose-invert overflow-y-auto">
                 <MarkdownRenderer content={mlMarkdown} />
               </div>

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

const mlMarkdown = `
# Custom ML Training Pipeline (Python)

Since browser sandboxes lack GPU acceleration and cannot securely store large 2GB+ audio datasets (like RAVDESS or CREMA-D), the actual **training** of a custom Speech Emotion Recognition (SER) model happens securely in a Python environment.

Below is the complete ML pipeline export to train your own custom Neural Network for Emotion Detection from raw audio (bypassing Gemini entirely for emotion prediction).

### \`train_emotion_model.py\`

\`\`\`python
import librosa
import soundfile
import os, glob, pickle
import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.neural_network import MLPClassifier
from sklearn.metrics import accuracy_score

# Extract features (mfcc, chroma, mel) from a sound file
def extract_feature(file_name, mfcc, chroma, mel):
    with soundfile.SoundFile(file_name) as sound_file:
        X = sound_file.read(dtype="float32")
        sample_rate = sound_file.samplerate
        if chroma:
            stft = np.abs(librosa.stft(X))
        result = np.array([])
        if mfcc:
            mfccs = np.mean(librosa.feature.mfcc(y=X, sr=sample_rate, n_mfcc=40).T, axis=0)
            result = np.hstack((result, mfccs))
        if chroma:
            chroma = np.mean(librosa.feature.chroma_stft(S=stft, sr=sample_rate).T, axis=0)
            result = np.hstack((result, chroma))
        if mel:
            mel = np.mean(librosa.feature.melspectrogram(y=X, sr=sr=sample_rate).T, axis=0)
            result = np.hstack((result, mel))
    return result

# Load data and extract features for each sound file (e.g., using RAVDESS Audio Dataset)
def load_data(test_size=0.2):
    x, y = [], []
    for file in glob.glob("data/Actor_*/*.wav"):
        file_name = os.path.basename(file)
        emotion = emotions[file_name.split("-")[2]]
        if emotion not in observed_emotions:
            continue
        feature = extract_feature(file, mfcc=True, chroma=True, mel=True)
        x.append(feature)
        y.append(emotion)
    return train_test_split(np.array(x), y, test_size=test_size, random_state=9)

# RAVDESS Dataset Mapping
emotions = {
  '01':'neutral', '02':'calm', '03':'happy', '04':'sad',
  '05':'angry', '06':'fearful', '07':'disgust', '08':'surprised'
}

observed_emotions = ['calm', 'happy', 'fearful', 'sad', 'angry']

print("Loading audio dataset...")
x_train, x_test, y_train, y_test = load_data(test_size=0.25)

# Initialize the Neural Network Layer (MLP Pattern)
model = MLPClassifier(alpha=0.01, batch_size=256, epsilon=1e-08, 
                      hidden_layer_sizes=(300,), learning_rate='adaptive', max_iter=500)
                      
print("Training the Custom Audio Model...")
model.fit(x_train, y_train)

y_pred = model.predict(x_test)
accuracy = accuracy_score(y_true=y_test, y_pred=y_pred)
print("Validation Accuracy: {:.2f}%".format(accuracy*100))

# Export the trained model weights
with open('emotion_model.pkl', 'wb') as f:
    pickle.dump(model, f)
print("Model saved to emotion_model.pkl")
\`\`\`

> **Next Steps:** Train this model locally, then copy the output \`emotion_model.pkl\` file into your production backend deployment! Watch how the Backend (Export) tab has updated to ingest this model.
`;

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

This environment restricts server-side AI execution to ensure sandbox safety. For **Production**, this updated \`FastAPI\` backend implementation dynamically loads the **Custom ML Model** you trained for Emotion Detection, and only uses Gemini for Transcript classification and Smart Replies!

### \`main.py\` (FastAPI)

\`\`\`python
from fastapi import FastAPI, UploadFile, File, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from google import genai
from google.genai import types
import json, os, base64, io, asyncio
import pickle
import numpy as np
import librosa

app = FastAPI(title="VocalIQ API with Custom ML")

# 1. Load Local Custom ML Engine
# Requires the emotion_model.pkl file generated via train_emotion_model.py
if os.path.exists('emotion_model.pkl'):
    with open('emotion_model.pkl', 'rb') as f:
        emotion_classifier = pickle.load(f)
else:
    emotion_classifier = None

# 2. Initialize Gemini Client (for Transcript & Generation ONLY)
client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))

def extract_audio_features(audio_bytes):
    # Librosa feature extraction map
    y, sr = librosa.load(io.BytesIO(audio_bytes), sr=None)
    mfccs = np.mean(librosa.feature.mfcc(y=y, sr=sr, n_mfcc=40).T, axis=0)
    stft = np.abs(librosa.stft(y))
    chroma = np.mean(librosa.feature.chroma_stft(S=stft, sr=sr).T, axis=0)
    mel = np.mean(librosa.feature.melspectrogram(y=y, sr=sr).T, axis=0)
    return np.hstack((mfccs, chroma, mel)).reshape(1, -1)

@app.post("/analyze-voice")
async def analyze_voice(file: UploadFile = File(...)):
    audio_bytes = await file.read()
    
    # ----------------------------------------------------
    # PHASE 1: CUSTOM ML EMOTION DETECTION (Bypassing Gemini)
    # ----------------------------------------------------
    detected_emotion = "neutral"
    if emotion_classifier:
        try:
            features = extract_audio_features(audio_bytes)
            detected_emotion = emotion_classifier.predict(features)[0]
        except Exception as e:
            detected_emotion = "error_fallback"

    # ----------------------------------------------------
    # PHASE 2: SPEECH-TO-TEXT & SMART REPLY (Gemini LLM)
    # ----------------------------------------------------
    prompt_config = types.GenerateContentConfig(
        response_mime_type="application/json",
        response_schema={
            "type": "OBJECT",
            "properties": {
                "transcript": {"type": "STRING"},
                "language": {"type": "STRING"},
                "aiTone": {"type": "STRING"},
                "reply": {"type": "STRING"}
            },
            "required": ["transcript", "language", "aiTone", "reply"]
        },
        system_instruction=f"""
        You are a smart conversational AI. 
        A Custom Audio ML Model detected the user's emotion as: {detected_emotion.upper()}
        Based strictly on this emotion:
        - If ANGRY: Respond calmly, de-escalate.
        - If SAD: Be supportive and uplifting.
        - If FEARFUL: Be reassuring.
        - If HAPPY: Match energy positively.
        Reply in the SAME LANGUAGE as the user speaks.
        """
    )
    
    # Send for Semantic extraction and smart reply
    response = client.models.generate_content(
        model="gemini-1.5-flash",
        contents=[
            types.Part.from_bytes(data=audio_bytes, mime_type=file.content_type),
            "Process audio into JSON based on configuration rules."
        ],
        config=prompt_config
    )
    
    analysis = json.loads(response.text)
    analysis['emotion'] = detected_emotion # Inject our Custom ML output!
    
    # Generate the appropriate Voice Audio feedback via TTS
    tts_response = client.models.generate_content(
        model="gemini-3.1-flash-tts-preview",
        contents=f"Speak with appropriate psychological tone: {analysis['reply']}",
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
\`\`\`

### 🚀 Google Cloud Run Deployment Setup

**1. Create \`Dockerfile\`**
\`\`\`dockerfile
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY . .
# Start the custom-hybrid server
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080"]
\`\`\`

**2. \`requirements.txt\`**
\`\`\`text
fastapi
uvicorn
python-multipart
google-genai
librosa
soundfile
scikit-learn
numpy
\`\`\`
`;


