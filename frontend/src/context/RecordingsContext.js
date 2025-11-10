import React, { createContext, useState, useContext, useCallback } from 'react';
import axios from 'axios';

const RecordingsContext = createContext();

export const useRecordings = () => {
  const context = useContext(RecordingsContext);
  if (!context) {
    throw new Error('useRecordings must be used within a RecordingsProvider');
  }
  return context;
};

export const RecordingsProvider = ({ children }) => {
  const [recordings, setRecordings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Call backend directly, bypassing the problematic proxy
  const API_BASE = process.env.REACT_APP_API_URL || 'http://localhost:5001/api/recordings';

  const fetchRecordings = useCallback(async () => {
    console.log('🔄 fetchRecordings called - fetching from:', API_BASE);
    setLoading(true);
    setError(null);
    try {
      const response = await axios.get(API_BASE);
      console.log('✅ fetchRecordings response:', response.data);
      console.log(`📊 Found ${response.data.length} recordings`);
      setRecordings(response.data);
      return response.data;
    } catch (err) {
      setError(err.message);
      console.error('❌ Error fetching recordings:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  const uploadRecording = async (audioBlob, duration, title, tags = [], contactInfo = {}) => {
    console.log('⬆️ uploadRecording called:', { 
      size: audioBlob.size, 
      duration, 
      title,
      tags,
      tagsStringified: JSON.stringify(tags),
      contactInfo,
      url: `${API_BASE}/upload`
    });
    
    const formData = new FormData();
    formData.append('audio', audioBlob, 'recording.webm');
    formData.append('duration', duration);
    formData.append('title', title);
    formData.append('tags', JSON.stringify(tags));
    formData.append('contactName', contactInfo.contactName || '');
    formData.append('contactEmail', contactInfo.contactEmail || '');
    formData.append('contactPhone', contactInfo.contactPhone || '');
    formData.append('isTarget', contactInfo.isTarget || false);
    
    console.log('📦 FormData tags field:', formData.get('tags'));

    try {
      const response = await axios.post(`${API_BASE}/upload`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      console.log('✅ uploadRecording response:', response.data);
      await fetchRecordings();
      return response.data;
    } catch (err) {
      console.error('❌ Error uploading recording:', err);
      throw err;
    }
  };

  const transcribeRecording = async (recordingId) => {
    try {
      // Transcription can take 5-10 seconds for longer recordings
      const response = await axios.post(
        `${API_BASE}/${recordingId}/transcribe`,
        {},
        { timeout: 60000 } // 60 second timeout
      );
      await fetchRecordings();
      return response.data;
    } catch (err) {
      console.error('Error transcribing recording:', err);
      console.error('Error details:', {
        message: err.message,
        code: err.code,
        response: err.response?.data
      });
      throw err;
    }
  };

  const analyzeRecording = async (recordingId) => {
    try {
      // Analysis can take 5-15 seconds depending on transcript length
      const response = await axios.post(
        `${API_BASE}/${recordingId}/analyze`,
        {},
        { timeout: 60000 } // 60 second timeout
      );
      await fetchRecordings();
      return response.data;
    } catch (err) {
      console.error('Error analyzing recording:', err);
      console.error('Error details:', {
        message: err.message,
        code: err.code,
        response: err.response?.data
      });
      throw err;
    }
  };

  const getRecording = async (recordingId) => {
    try {
      const response = await axios.get(`${API_BASE}/${recordingId}`);
      return response.data;
    } catch (err) {
      console.error('Error getting recording:', err);
      throw err;
    }
  };

  const deleteRecording = async (recordingId) => {
    try {
      await axios.delete(`${API_BASE}/${recordingId}`);
      await fetchRecordings();
    } catch (err) {
      console.error('Error deleting recording:', err);
      throw err;
    }
  };

  const value = {
    recordings,
    loading,
    error,
    fetchRecordings,
    uploadRecording,
    transcribeRecording,
    analyzeRecording,
    getRecording,
    deleteRecording
  };

  return (
    <RecordingsContext.Provider value={value}>
      {children}
    </RecordingsContext.Provider>
  );
};

