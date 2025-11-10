import React, { useState, useRef, useEffect } from 'react';
import './RecordingInterface.css';
import { useRecordings } from '../context/RecordingsContext';
import { useAppState } from '../context/AppStateContext';
import { useTags } from '../context/TagsContext';

function RecordingInterface({ compact = true, metadataOnly = false }) {
  const [recordingTitle, setRecordingTitle] = useState('');
  const [selectedTags, setSelectedTags] = useState([]);
  const [liveTranscript, setLiveTranscript] = useState('');
  
  // Contact information fields
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [isTarget, setIsTarget] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [processing, setProcessing] = useState(false);

  const audioChunksRef = useRef([]);
  const mediaRecorderRef = useRef(null);
  const durationRef = useRef(0);
  const timerRef = useRef(null);
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const animationFrameRef = useRef(null);
  
  // Use refs to always have access to latest values in callbacks
  const selectedTagsRef = useRef([]);
  const recordingTitleRef = useRef('');
  const contactInfoRef = useRef({
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    isTarget: false
  });

  const { uploadRecording, transcribeRecording, analyzeRecording, fetchRecordings } = useRecordings();
  const { state: appState, finalizeRecordingStop } = useAppState();
  const { allTags } = useTags();

  // Keep refs in sync with state
  useEffect(() => {
    selectedTagsRef.current = selectedTags;
  }, [selectedTags]);

  useEffect(() => {
    recordingTitleRef.current = recordingTitle;
  }, [recordingTitle]);

  useEffect(() => {
    contactInfoRef.current = {
      contactName,
      contactEmail,
      contactPhone,
      isTarget
    };
  }, [contactName, contactEmail, contactPhone, isTarget]);

  // Start recording when sidebar starts it
  useEffect(() => {
    if (appState.isRecording && !mediaRecorderRef.current) {
      startActualRecording();
    }
  }, [appState.isRecording]);

  // Watch for when sidebar stop button is clicked
  useEffect(() => {
    if (appState.stopRequested && mediaRecorderRef.current) {
      console.log('🛑 SIDEBAR STOP DETECTED - Stopping recording...');
      stopActualRecording();
    }
  }, [appState.stopRequested]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      if (audioContextRef.current) audioContextRef.current.close();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
        mediaRecorderRef.current.stream.getTracks().forEach(track => track.stop());
      }
    };
  }, []);

  const startActualRecording = async () => {
    console.log('🎙️ Starting actual recording...');
    try {
      // Check permissions
      try {
        const permissionStatus = await navigator.permissions.query({ name: 'microphone' });
        console.log('🔐 Microphone permission status:', permissionStatus.state);
      } catch (permError) {
        console.log('⚠️ Permission query not supported, continuing...');
      }

      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 44100
        }
      });
      console.log('✅ Microphone access granted');
      
      // Setup audio visualization
      audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)();
      analyserRef.current = audioContextRef.current.createAnalyser();
      const source = audioContextRef.current.createMediaStreamSource(stream);
      source.connect(analyserRef.current);
      analyserRef.current.fftSize = 256;

      // Detect best supported audio format
      const mimeTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
        'audio/wav'
      ];

      let selectedMimeType = null;
      for (const mimeType of mimeTypes) {
        if (MediaRecorder.isTypeSupported(mimeType)) {
          selectedMimeType = mimeType;
          console.log('Using audio format:', mimeType);
          break;
        }
      }

      const options = selectedMimeType ? { mimeType: selectedMimeType } : {};
      const mediaRecorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = handleRecordingStop;
      mediaRecorder.onerror = (event) => {
        console.error('MediaRecorder error:', event.error);
        alert(`Recording error: ${event.error.name}`);
      };

      mediaRecorder.start();
      durationRef.current = 0;

      timerRef.current = setInterval(() => {
        durationRef.current += 1;
      }, 1000);
      
      console.log('✅ Recording started successfully');
    } catch (error) {
      console.error('Error starting recording:', error);
      let errorMessage = 'Could not access microphone. ';
      
      if (error.name === 'NotAllowedError') {
        errorMessage += 'Please grant microphone permissions.';
      } else if (error.name === 'NotFoundError') {
        errorMessage += 'No microphone found on this device.';
      } else if (error.name === 'NotReadableError') {
        errorMessage += 'Microphone is already in use by another application.';
      } else {
        errorMessage += 'Please check your microphone settings.';
      }
      
      alert(errorMessage);
      finalizeRecordingStop();
    }
  };

  const stopActualRecording = () => {
    console.log('🛑 stopActualRecording called');
    
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      console.log('✅ Stopping MediaRecorder...');
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current.stream.getTracks().forEach(track => track.stop());
      
      if (timerRef.current) clearInterval(timerRef.current);
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      if (audioContextRef.current) audioContextRef.current.close();
      
      console.log('✅ MediaRecorder stopped - handleRecordingStop will be called automatically');
    }
  };

  const handleRecordingStop = async () => {
    console.log('📝 handleRecordingStop called');
    
    const mimeType = mediaRecorderRef.current?.mimeType || 'audio/webm';
    const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
    
    const recordedDuration = durationRef.current;
    // Use ref values to get the latest data
    const title = recordingTitleRef.current || `Recording ${new Date().toLocaleString()}`;
    const tagsToSend = selectedTagsRef.current;
    const contactInfo = contactInfoRef.current;
    
    console.log(`📊 Recording Details:
    - Duration: ${recordedDuration}s
    - Size: ${(audioBlob.size / 1024 / 1024).toFixed(2)}MB
    - Chunks: ${audioChunksRef.current.length}`);
    
    setUploading(true);
    setLiveTranscript('Processing recording...');
    
    try {
      console.log('⬆️ Starting upload...');
      console.log('🏷️ Selected tags being sent (from ref):', tagsToSend);
      console.log('🏷️ Number of tags:', tagsToSend.length);
      const uploadResult = await uploadRecording(audioBlob, recordedDuration, title, tagsToSend, contactInfo);
      
      setProcessing(true);
      setLiveTranscript('Transcribing audio...');
      
      await new Promise(resolve => setTimeout(resolve, 500));
      
      // Transcribe
      try {
        await transcribeRecording(uploadResult.recordingId);
        setLiveTranscript('Transcription complete! ✅');
      } catch (transcribeError) {
        console.error('❌ Transcription failed:', transcribeError);
        setLiveTranscript('Transcription failed, but recording saved.');
      }
      
      // Analyze
      setLiveTranscript('Analyzing content...');
      try {
        await analyzeRecording(uploadResult.recordingId);
      } catch (analyzeError) {
        console.error('⚠️ Analysis failed:', analyzeError);
      }
      
      // Clear form
      setRecordingTitle('');
      setContactName('');
      setContactEmail('');
      setContactPhone('');
      setIsTarget(false);
      setSelectedTags([]);
      
      // Clear state after a delay
      setTimeout(() => {
        setLiveTranscript('');
      }, 2000);
      
      alert('Recording processed successfully! 🎉');
      
      await new Promise(resolve => setTimeout(resolve, 500));
      await fetchRecordings();
      
      // Reset MediaRecorder reference
      mediaRecorderRef.current = null;
      audioChunksRef.current = [];
      
      finalizeRecordingStop();
    } catch (error) {
      console.error('❌ Error processing recording:', error);
      alert('Error processing recording: ' + (error.message || 'Unknown error'));
      setLiveTranscript('');
      mediaRecorderRef.current = null;
      finalizeRecordingStop();
    } finally {
      setUploading(false);
      setProcessing(false);
    }
  };

  const toggleTag = (tag) => {
    const isSelected = selectedTags.some(t => t.name === tag.name);
    if (isSelected) {
      const newTags = selectedTags.filter(t => t.name !== tag.name);
      setSelectedTags(newTags);
      console.log('🏷️ Tag removed:', tag.name, '| Remaining tags:', newTags);
    } else {
      const newTags = [...selectedTags, tag];
      setSelectedTags(newTags);
      console.log('🏷️ Tag added:', tag.name, '| All selected tags:', newTags);
    }
  };

  // If metadataOnly mode, show only the input fields
  if (metadataOnly) {
    return (
      <div className="recording-metadata-section">
        {/* Title Input */}
        <div className="metadata-input-bar">
          <span className="text-xl">🎙️</span>
          <input
            type="text"
            placeholder="Enter call title (optional)..."
            className="flex-1 bg-transparent text-white text-sm focus:outline-none placeholder-bodydark"
            value={recordingTitle}
            onChange={(e) => setRecordingTitle(e.target.value)}
          />
        </div>

        {/* Tags & Contact Fields */}
        <div className="metadata-fields">
          {/* Tags Row */}
          <div className="metadata-row">
            <label className="metadata-label-compact">🏷️ Tags:</label>
            <div className="flex flex-wrap gap-2 flex-1">
              {allTags.map((tag) => {
                const isSelected = selectedTags.some(t => t.name === tag.name);
                return (
                  <button
                    key={tag.name}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className="tag-button-compact"
                    style={{ 
                      backgroundColor: isSelected ? tag.color : 'transparent',
                      borderColor: tag.color,
                      color: isSelected ? '#fff' : '#8b92a7'
                    }}
                  >
                    {tag.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Contact Fields Row */}
          <div className="metadata-row">
            <label className="metadata-label-compact">👤 Contact:</label>
            <div className="flex flex-wrap gap-2 flex-1">
              <input
                type="text"
                placeholder="Name"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                className="contact-input-compact"
              />
              <input
                type="email"
                placeholder="Email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="contact-input-compact"
              />
              <input
                type="tel"
                placeholder="Phone"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="contact-input-compact"
              />
              <label className="target-toggle-compact">
                <input
                  type="checkbox"
                  checked={isTarget}
                  onChange={(e) => setIsTarget(e.target.checked)}
                />
                <span className="toggle-slider"></span>
                <span className="toggle-label">Target</span>
              </label>
            </div>
          </div>
        </div>

        {/* Processing Indicator */}
        {(uploading || processing) && (
          <div className="flex items-center gap-3 p-4 bg-brand-500/10 border border-brand-500/30 rounded-lg mb-4">
            <div className="w-5 h-5 border-2 border-brand-500 border-t-transparent rounded-full animate-spin"></div>
            <span className="text-sm text-white">
              {uploading && !processing && 'Uploading recording...'}
              {processing && 'Processing with AI...'}
            </span>
          </div>
        )}

        {/* Live Transcription Display */}
        {liveTranscript && (
          <div className="live-transcript-box">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs uppercase tracking-wider text-bodydark font-semibold">Status</span>
            </div>
            <p className="text-sm text-white whitespace-pre-wrap">{liveTranscript}</p>
          </div>
        )}
      </div>
    );
  }

  // If not metadataOnly, return null (sidebar handles recording UI)
  return null;
}

export default RecordingInterface;
