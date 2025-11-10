import React, { useState, useEffect } from 'react';
import { useRecordings } from '../context/RecordingsContext';

function RecordingsList({ onViewRecording, onBulkSelectChange }) {
  const { recordings, deleteRecording } = useRecordings();
  
  // Multi-select state
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedCards, setSelectedCards] = useState(new Set());
  const [longPressTimer, setLongPressTimer] = useState(null);
  const [pressingCard, setPressingCard] = useState(null);

  const formatDateCompact = (dateString) => {
    const date = new Date(dateString);
    const month = date.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
    const day = date.getDate();
    const time = date.toLocaleTimeString('en-US', { 
      hour: 'numeric', 
      minute: '2-digit', 
      hour12: true 
    });
    return `${month} ${day} • ${time}`;
  };

  const formatDuration = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'complete':
      case 'transcribed': // Transcribed should show as complete
        return 'status-complete';
      case 'transcribing':
      case 'analyzing':
        return 'status-processing';
      case 'error':
        return 'status-error';
      default:
        return 'status-uploaded';
    }
  };

  const getStatusLabel = (status) => {
    switch (status) {
      case 'complete':
        return 'Complete';
      case 'transcribed': // Show as "Transcribed" instead of "Uploaded"
        return 'Transcribed';
      case 'transcribing':
        return 'Transcribing';
      case 'analyzing':
        return 'Analyzing';
      case 'error':
        return 'Error';
      default:
        return 'Uploaded';
    }
  };

  // Multi-select handlers
  const toggleCardSelection = (cardId) => {
    setSelectedCards(prev => {
      const newSet = new Set(prev);
      if (newSet.has(cardId)) {
        newSet.delete(cardId);
      } else {
        newSet.add(cardId);
      }
      if (newSet.size === 0) {
        setMultiSelectMode(false);
      }
      return newSet;
    });
  };

  const selectAll = () => {
    setSelectedCards(new Set(recordings.map(r => r.id)));
  };

  const exitMultiSelect = () => {
    setMultiSelectMode(false);
    setSelectedCards(new Set());
  };

  const handleBulkDelete = async () => {
    try {
      await Promise.all(
        Array.from(selectedCards).map(id => deleteRecording(id))
      );
      exitMultiSelect();
    } catch (error) {
      alert('Error deleting recordings');
      console.error(error);
    }
  };

  // Long-press gesture handlers
  const handlePressStart = (e, cardId) => {
    e.preventDefault();
    setPressingCard(cardId);
    
    const timer = setTimeout(() => {
      setMultiSelectMode(true);
      toggleCardSelection(cardId);
      setPressingCard(null);
    }, 500);
    
    setLongPressTimer(timer);
  };

  const handlePressEnd = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      setLongPressTimer(null);
    }
    setPressingCard(null);
  };

  const handlePressMove = () => {
    handlePressEnd();
  };

  const handleDelete = async (id, title, e) => {
    e.stopPropagation();
    if (window.confirm(`Delete "${title}"?`)) {
      try {
        await deleteRecording(id);
      } catch (error) {
        alert('Error deleting recording');
      }
    }
  };

  // Assign color variants to cards (Tailwind classes)
  const getCardBorderColor = (index) => {
    const colors = [
      'border-t-[#c97a4a]', // orange
      'border-t-[#5b7fb8]', // blue
      'border-t-[#8b6bad]', // purple
      'border-t-[#5a9473]', // green
      'border-t-[#4a9fa8]', // teal
      'border-t-[#b86f8f]', // pink
    ];
    return colors[index % colors.length];
  };

  // ESC key to exit multi-select
  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key === 'Escape' && multiSelectMode) {
        exitMultiSelect();
      }
    };
    
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [multiSelectMode]);

  // Notify parent of bulk select state
  useEffect(() => {
    if (onBulkSelectChange) {
      onBulkSelectChange(multiSelectMode ? {
        count: selectedCards.size,
        onSelectAll: selectAll,
        onDeselectAll: exitMultiSelect,
        onDelete: handleBulkDelete
      } : null);
    }
  }, [multiSelectMode, selectedCards.size]);

  if (recordings.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
        <div className="text-6xl mb-4 opacity-30 grayscale">🎙️</div>
        <p className="text-lg text-white mb-2">No recordings yet</p>
        <p className="text-sm text-bodydark">Click the mic icon in the sidebar to get started</p>
      </div>
    );
  }

  return (
    <div 
      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && multiSelectMode) {
          exitMultiSelect();
        }
      }}
    >
      {recordings.map((recording, index) => {
        const isSelected = selectedCards.has(recording.id);
        const isPressing = pressingCard === recording.id;
        
        return (
        <div
          key={recording.id}
          onMouseDown={(e) => handlePressStart(e, recording.id)}
          onMouseUp={handlePressEnd}
          onMouseLeave={handlePressEnd}
          onMouseMove={handlePressMove}
          onTouchStart={(e) => handlePressStart(e, recording.id)}
          onTouchEnd={handlePressEnd}
          onTouchMove={handlePressMove}
          className={`
            relative
            bg-gray-dark rounded-xl border border-strokedark ${getCardBorderColor(index)}
            border-t-4 p-4
            transition-all duration-200 ease-out
            ${isSelected 
              ? 'ring-2 ring-error-500 scale-95 bg-error-500/10 shadow-lg shadow-error-500/20' 
              : isPressing
              ? 'scale-98 opacity-75'
              : 'hover:shadow-lg hover:-translate-y-0.5 hover:border-gray-700'
            }
            ${multiSelectMode ? 'cursor-pointer' : (recording.status === 'complete' || recording.status === 'transcribed') ? 'cursor-pointer' : 'cursor-default'}
          `}
          onClick={(e) => {
            if (multiSelectMode) {
              e.stopPropagation();
              toggleCardSelection(recording.id);
            } else if (recording.status === 'complete' || recording.status === 'transcribed') {
              onViewRecording(recording.id);
            }
          }}
        >
          {/* Selection Checkmark Badge */}
          {isSelected && (
            <div className="absolute -top-2 -right-2 w-8 h-8 bg-error-500 rounded-full flex items-center justify-center text-white text-sm font-bold shadow-lg animate-in zoom-in duration-200">
              ✓
            </div>
          )}
          {/* Header - Date/Time as Title */}
          <div className="flex justify-between items-start mb-2 gap-3">
            <div className="flex-1 min-w-0">
              <h3 className="text-base font-bold text-white mb-1 tracking-wide">
                {formatDateCompact(recording.createdAt)}
              </h3>
            </div>
            <span
              className={`
                px-2.5 py-1 rounded-md text-[10px] font-semibold uppercase tracking-wider whitespace-nowrap
                ${recording.status === 'complete' || recording.status === 'transcribed' 
                  ? 'bg-success-500/20 text-success-500 border border-success-500/30' 
                  : recording.status === 'transcribing' || recording.status === 'analyzing'
                  ? 'bg-card-purple/20 text-card-purple border border-card-purple/30'
                  : recording.status === 'error'
                  ? 'bg-error-500/20 text-error-500 border border-error-500/30'
                  : 'bg-card-blue/20 text-card-blue border border-card-blue/30'
                }
              `}
            >
              {getStatusLabel(recording.status)}
            </span>
          </div>

          {/* Synopsis - Inline AI Summary */}
          <div className="mb-3">
            <p className="text-sm text-bodydark line-clamp-2 leading-relaxed">
              {recording.analysis?.summary || 'No description available yet.'}
            </p>
          </div>

          {/* Footer */}
          <div className="flex justify-between items-center pt-3 border-t border-strokedark">
            <div className="flex gap-3 flex-wrap items-center text-xs">
              <span className="flex items-center gap-1.5 text-bodydark">
                ⏱️ {formatDuration(recording.duration)}
              </span>
              {recording.analysis?.actionItems && recording.analysis.actionItems.length > 0 && (
                <span className="flex items-center gap-1.5 text-bodydark">
                  ✓ {recording.analysis.actionItems.length} tasks
                </span>
              )}
              {/* Tags in footer */}
              {recording.tags && recording.tags.length > 0 ? (
                recording.tags.map((tag, i) => (
                  <span
                    key={i}
                    className="px-2 py-0.5 rounded text-xs font-medium text-white"
                    style={{ backgroundColor: tag.color }}
                  >
                    {tag.name}
                  </span>
                ))
              ) : (
                <span className="text-bodydark/50 italic">No tags</span>
              )}
            </div>
            <button
              className="
                p-2 rounded-lg text-lg opacity-40 hover:opacity-100
                transition-all duration-200 hover:bg-error-500/20 hover:text-error-500
                hover:scale-110
              "
              onClick={(e) => handleDelete(recording.id, recording.title, e)}
              title="Delete recording"
            >
              🗑️
            </button>
          </div>
        </div>
        );
      })}
    </div>
  );
}

export default RecordingsList;

