const path = require('path');
const fs = require('fs-extra');
const OpenAI = require('openai');
const storageManager = require('../utils/storageManager');
const costTracker = require('../utils/costTracker');

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const RECORDINGS_FILE = path.join(__dirname, '../data/recordings.json');
const TRANSCRIPTIONS_DIR = path.join(__dirname, '../data/transcriptions');
const RECORDINGS_DIR = path.join(__dirname, '../recordings');

// Helper function to read recordings database
async function getRecordingsDB() {
  const data = await fs.readJson(RECORDINGS_FILE);
  return data;
}

// Helper function to save recordings database
async function saveRecordingsDB(data) {
  await fs.writeJson(RECORDINGS_FILE, data, { spaces: 2 });
}

// Upload recording
exports.uploadRecording = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No audio file uploaded' });
    }

    const recordingId = path.parse(req.file.filename).name;
    const { duration, title, tags, contactName, contactEmail, contactPhone, isTarget } = req.body;
    const createdAt = new Date();

    console.log('🏷️ Raw tags from request:', tags);
    console.log('🏷️ Tags type:', typeof tags);

    // Parse tags if provided
    let parsedTags = [];
    if (tags) {
      try {
        parsedTags = JSON.parse(tags);
        console.log('✅ Parsed tags:', parsedTags);
      } catch (err) {
        console.error('❌ Error parsing tags:', err);
      }
    } else {
      console.log('⚠️ No tags provided in request');
    }

    // Move file to organized location
    const organizedPath = storageManager.getRecordingPath(createdAt);
    const targetPath = path.join(organizedPath, req.file.filename);
    await storageManager.moveToOrganizedLocation(req.file.path, targetPath);

    const recordingData = {
      id: recordingId,
      filename: req.file.filename,
      filepath: targetPath,
      title: title || `Recording ${createdAt.toLocaleDateString()}`,
      duration: parseFloat(duration) || 0,
      size: req.file.size,
      mimeType: req.file.mimetype,
      createdAt: createdAt.toISOString(),
      status: 'uploaded',
      transcription: null,
      analysis: null,
      tags: parsedTags,
      contactName: contactName || '',
      contactEmail: contactEmail || '',
      contactPhone: contactPhone || '',
      isTarget: isTarget === 'true' || isTarget === true
    };

    const recordings = await getRecordingsDB();
    recordings.push(recordingData);
    await saveRecordingsDB(recordings);

    // Backup database after every 10 uploads
    if (recordings.length % 10 === 0) {
      await storageManager.backupDatabase().catch(err => 
        console.error('Backup failed:', err)
      );
    }

    res.json({ 
      success: true, 
      recordingId,
      recording: recordingData
    });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Failed to upload recording', details: error.message });
  }
};

// Transcribe recording using OpenAI Whisper
exports.transcribeRecording = async (req, res) => {
  console.log('=============================================');
  console.log('🎤 TRANSCRIPTION ENDPOINT CALLED');
  console.log('Request method:', req.method);
  console.log('Request path:', req.path);
  console.log('=============================================');
  
  try {
    const { id } = req.params;
    console.log(`📝 Recording ID: ${id}`);
    
    const recordings = await getRecordingsDB();
    const recording = recordings.find(r => r.id === id);
    
    if (!recording) {
      console.log('❌ Recording not found');
      return res.status(404).json({ error: 'Recording not found' });
    }

    console.log(`📄 Recording details:`, {
      id: recording.id,
      duration: recording.duration,
      filepath: recording.filepath,
      size: recording.size
    });

    // Validate audio file exists and has content
    if (recording.duration === 0) {
      console.log('❌ Recording has zero duration');
      recording.status = 'error';
      recording.error = 'Recording has zero duration';
      await saveRecordingsDB(recordings);
      return res.status(400).json({ 
        error: 'Cannot transcribe recording with zero duration',
        hint: 'This is likely a bug - the recording duration was not captured properly'
      });
    }

    // Check if file exists
    if (!await fs.pathExists(recording.filepath)) {
      console.log('❌ Audio file not found at:', recording.filepath);
      recording.status = 'error';
      recording.error = 'Audio file not found';
      await saveRecordingsDB(recordings);
      return res.status(404).json({ error: 'Audio file not found' });
    }

    // Update status to processing
    recording.status = 'transcribing';
    await saveRecordingsDB(recordings);
    console.log('✅ Status updated to transcribing');

    // Estimate cost
    try {
      const costEstimate = costTracker.estimateCost(recording.duration);
      console.log(`📊 Estimated cost: $${costEstimate.totalCost.toFixed(4)}`);
    } catch (costError) {
      console.log('⚠️  Cost estimation failed:', costError.message);
    }

    // Send audio to OpenAI Whisper API
    console.log('🌐 Sending to OpenAI Whisper...');
    console.log('📂 Reading file from:', recording.filepath);
    
    // Read file and create a proper stream
    const audioStream = fs.createReadStream(recording.filepath);
    
    console.log('📦 File stream created, calling OpenAI...');
    
    let transcription;
    try {
      transcription = await openai.audio.transcriptions.create({
        file: audioStream,
        model: 'whisper-1',
        response_format: 'verbose_json'
      });
      
      console.log('✅ OpenAI call successful');
    } catch (openaiError) {
      console.error('❌ OpenAI API error:', openaiError);
      console.error('Error type:', openaiError.constructor.name);
      console.error('Error message:', openaiError.message);
      console.error('Error stack:', openaiError.stack);
      throw openaiError;
    }
    
    console.log('✅ Transcription received from OpenAI');
    console.log('Transcription text length:', transcription.text?.length || 0);
    console.log('Segments count:', transcription.segments?.length || 0);

    // Track actual usage
    try {
      const durationMinutes = recording.duration / 60;
      await costTracker.trackWhisperUsage(id, durationMinutes);
      console.log('✅ Cost tracking complete');
    } catch (trackError) {
      console.log('⚠️  Cost tracking failed:', trackError.message);
    }

    // Process transcription with improved speaker diarization
    console.log('🔄 Processing speakers...');
    const processedTranscription = processTranscriptionWithSpeakers(transcription);
    console.log('✅ Speaker processing complete');

    // Save transcription to organized file path
    console.log('💾 Saving transcription...');
    const recordingDate = new Date(recording.createdAt);
    const transcriptionPath = storageManager.getTranscriptionPath(id, recordingDate);
    console.log('Transcription path:', transcriptionPath);
    await storageManager.ensureDirectory(path.dirname(transcriptionPath));
    await fs.writeJson(transcriptionPath, processedTranscription, { spaces: 2 });
    console.log('✅ Transcription saved');

    // Update recording in database
    console.log('📝 Updating database...');
    recording.transcription = transcriptionPath;
    recording.status = 'transcribed';
    await saveRecordingsDB(recordings);
    console.log('✅ Database updated');

    console.log('📤 Sending response...');
    res.json({ 
      success: true, 
      recordingId: id,
      transcription: processedTranscription
    });
    console.log('✅ Response sent successfully');
  } catch (error) {
    console.error('Transcription error:', error);
    console.error('Error details:', {
      message: error.message,
      response: error.response?.data,
      status: error.response?.status
    });
    
    // Update status to error
    try {
      const recordings = await getRecordingsDB();
      const recording = recordings.find(r => r.id === req.params.id);
      if (recording) {
        recording.status = 'error';
        recording.error = error.message;
        await saveRecordingsDB(recordings);
      }
    } catch (dbError) {
      console.error('Error updating database:', dbError);
    }
    
    const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error';
    res.status(500).json({ 
      error: 'Failed to transcribe recording', 
      details: errorMessage,
      hint: 'Check if the audio file is valid and OpenAI API key is correct'
    });
  }
};

// Analyze recording using OpenAI GPT-4
exports.analyzeRecording = async (req, res) => {
  console.log('🔍 Starting analysis...');
  try {
    const { id } = req.params;
    console.log(`📝 Recording ID: ${id}`);
    
    const recordings = await getRecordingsDB();
    const recording = recordings.find(r => r.id === id);
    
    if (!recording) {
      console.log('❌ Recording not found');
      return res.status(404).json({ error: 'Recording not found' });
    }

    if (!recording.transcription) {
      console.log('❌ Recording has no transcription');
      return res.status(400).json({ error: 'Recording must be transcribed first' });
    }

    console.log('📄 Transcription file:', recording.transcription);

    // Update status to analyzing
    recording.status = 'analyzing';
    await saveRecordingsDB(recordings);
    console.log('✅ Status updated to analyzing');

    // Read transcription
    console.log('📖 Reading transcription file...');
    const transcriptionData = await fs.readJson(recording.transcription);
    const fullText = transcriptionData.segments.map(s => s.text).join(' ');
    console.log(`📝 Text length: ${fullText.length} characters`);

    // Send to OpenAI GPT-4 for analysis
    console.log('🌐 Calling OpenAI GPT-4...');
    const completion = await openai.chat.completions.create({
      model: 'gpt-4-turbo-preview',
      messages: [
        {
          role: 'system',
          content: 'You are an AI assistant that analyzes meeting transcriptions. Provide a concise summary and extract actionable items. Format your response as JSON with keys: "summary" (string), "keyPoints" (array of strings), and "actionItems" (array of objects with "task" and "priority" fields where priority is "high", "medium", or "low").'
        },
        {
          role: 'user',
          content: `Please analyze this meeting transcription and provide a summary with action items:\n\n${fullText}`
        }
      ],
      response_format: { type: 'json_object' }
    });

    console.log('✅ Analysis received from OpenAI');
    const analysis = JSON.parse(completion.choices[0].message.content);
    console.log('📊 Analysis parsed successfully');

    // Track GPT-4 usage
    console.log('💰 Tracking GPT-4 usage...');
    const usage = completion.usage;
    try {
      await costTracker.trackGPT4Usage(id, usage.prompt_tokens, usage.completion_tokens);
      console.log(`✅ Cost tracking complete (${usage.total_tokens} tokens)`);
    } catch (trackError) {
      console.log('⚠️  Cost tracking failed:', trackError.message);
    }

    // Save analysis to transcription file
    console.log('💾 Saving analysis to transcription file...');
    transcriptionData.analysis = analysis;
    await fs.writeJson(recording.transcription, transcriptionData, { spaces: 2 });
    console.log('✅ Analysis saved to file');

    // Update recording in database
    console.log('📝 Updating database...');
    recording.analysis = analysis;
    recording.status = 'complete';
    await saveRecordingsDB(recordings);
    console.log('✅ Database updated');

    console.log('📤 Sending response...');
    res.json({ 
      success: true, 
      recordingId: id,
      analysis
    });
    console.log('✅ Response sent successfully');
  } catch (error) {
    console.error('Analysis error:', error);
    console.error('Error details:', {
      message: error.message,
      response: error.response?.data,
      status: error.response?.status
    });
    
    // Update status to error
    try {
      const recordings = await getRecordingsDB();
      const recording = recordings.find(r => r.id === req.params.id);
      if (recording) {
        recording.status = 'error';
        recording.error = error.message;
        await saveRecordingsDB(recordings);
      }
    } catch (dbError) {
      console.error('Error updating database:', dbError);
    }
    
    const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error';
    res.status(500).json({ 
      error: 'Failed to analyze recording', 
      details: errorMessage,
      hint: 'Check if transcription exists and OpenAI API key is correct'
    });
  }
};

// Get single recording
exports.getRecording = async (req, res) => {
  try {
    const { id } = req.params;
    
    const recordings = await getRecordingsDB();
    const recording = recordings.find(r => r.id === id);
    
    if (!recording) {
      return res.status(404).json({ error: 'Recording not found' });
    }

    // Load transcription if available
    if (recording.transcription && await fs.pathExists(recording.transcription)) {
      const transcriptionData = await fs.readJson(recording.transcription);
      recording.transcriptionData = transcriptionData;
    }

    res.json(recording);
  } catch (error) {
    console.error('Get recording error:', error);
    res.status(500).json({ error: 'Failed to get recording', details: error.message });
  }
};

// Get all recordings
exports.getAllRecordings = async (req, res) => {
  try {
    const recordings = await getRecordingsDB();
    // Sort by creation date, most recent first
    recordings.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(recordings);
  } catch (error) {
    console.error('Get all recordings error:', error);
    res.status(500).json({ error: 'Failed to get recordings', details: error.message });
  }
};

// Delete recording
exports.deleteRecording = async (req, res) => {
  try {
    const { id } = req.params;
    
    const recordings = await getRecordingsDB();
    const recordingIndex = recordings.findIndex(r => r.id === id);
    
    if (recordingIndex === -1) {
      return res.status(404).json({ error: 'Recording not found' });
    }

    const recording = recordings[recordingIndex];

    // Delete audio file
    if (await fs.pathExists(recording.filepath)) {
      await fs.remove(recording.filepath);
    }

    // Delete transcription file
    if (recording.transcription && await fs.pathExists(recording.transcription)) {
      await fs.remove(recording.transcription);
    }

    // Remove from database
    recordings.splice(recordingIndex, 1);
    await saveRecordingsDB(recordings);

    res.json({ success: true, message: 'Recording deleted' });
  } catch (error) {
    console.error('Delete recording error:', error);
    res.status(500).json({ error: 'Failed to delete recording', details: error.message });
  }
};

// Helper function to process transcription with improved speaker diarization
function processTranscriptionWithSpeakers(transcription) {
  const segments = transcription.segments || [];
  
  if (segments.length === 0) {
    return {
      text: transcription.text,
      duration: transcription.duration,
      language: transcription.language,
      segments: [],
      speakers: {}
    };
  }

  let currentSpeaker = 1;
  let lastEndTime = 0;
  const PAUSE_THRESHOLD = 1.5; // seconds - reduced for better switching
  const LONG_PAUSE_THRESHOLD = 3.0; // seconds - definitely new speaker
  
  // Track speech patterns for smarter detection
  let speakerTurnDuration = 0;
  const TURN_TAKING_THRESHOLD = 15; // seconds - long monologues suggest switching

  const processedSegments = segments.map((segment, index) => {
    const pauseDuration = segment.start - lastEndTime;
    const segmentDuration = segment.end - segment.start;
    
    // Decision logic for speaker switching
    let shouldSwitch = false;
    
    // Long pause = definitely new speaker
    if (pauseDuration > LONG_PAUSE_THRESHOLD) {
      shouldSwitch = true;
      speakerTurnDuration = 0;
    } 
    // Medium pause + long current turn = probably new speaker
    else if (pauseDuration > PAUSE_THRESHOLD && speakerTurnDuration > TURN_TAKING_THRESHOLD) {
      shouldSwitch = true;
      speakerTurnDuration = 0;
    }
    // Check for back-and-forth pattern (short segments alternating)
    else if (pauseDuration > PAUSE_THRESHOLD && segmentDuration < 5) {
      shouldSwitch = true;
      speakerTurnDuration = 0;
    }
    
    if (shouldSwitch) {
      currentSpeaker = currentSpeaker === 1 ? 2 : 1;
    }
    
    speakerTurnDuration += segmentDuration;
    lastEndTime = segment.end;
    
    return {
      ...segment,
      speaker: `Speaker ${currentSpeaker}`,
      speakerId: currentSpeaker,
      confidence: pauseDuration > LONG_PAUSE_THRESHOLD ? 'high' : 'medium'
    };
  });

  // Create speaker metadata with editable names
  const speakers = {
    1: { id: 1, name: 'Speaker 1', defaultName: 'Speaker 1', color: '#6366f1' },
    2: { id: 2, name: 'Speaker 2', defaultName: 'Speaker 2', color: '#8b5cf6' }
  };

  return {
    text: transcription.text,
    duration: transcription.duration,
    language: transcription.language,
    segments: processedSegments,
    speakers: speakers,
    diarizationNote: 'Speaker detection is automatic and may need adjustment. You can edit speaker names.'
  };
}

