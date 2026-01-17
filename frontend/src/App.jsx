import { useState, useRef } from 'react';
import { useUpload } from './hooks/useUpload';
import './index.css';

function App() {
  const {
    uploadId,
    filename,
    chunkStates,
    progress,
    status,
    speed,
    eta,
    error,
    finalHash,
    zipEntries,
    startUpload,
    resumeUpload
  } = useUpload();

  const fileInputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [resumeId, setResumeId] = useState('');

  const handleFileSelect = (file) => {
    if (file && file.type === 'application/zip' || file.name.endsWith('.zip')) {
      startUpload(file);
    } else {
      alert('Please select a ZIP file');
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    
    const file = e.dataTransfer.files[0];
    if (file) {
      handleFileSelect(file);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleFileInput = (e) => {
    const file = e.target.files[0];
    if (file) {
      handleFileSelect(file);
    }
  };

  const handleResume = () => {
    if (resumeId.trim()) {
      resumeUpload(resumeId.trim());
    }
  };

  const formatTime = (seconds) => {
    if (!seconds) return '--';
    if (seconds < 60) return `${Math.round(seconds)}s`;
    const mins = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);
    return `${mins}m ${secs}s`;
  };

  const getStatusClass = () => {
    switch (status) {
      case 'uploading':
        return 'status-uploading';
      case 'processing':
        return 'status-processing';
      case 'completed':
        return 'status-completed';
      case 'failed':
        return 'status-failed';
      default:
        return '';
    }
  };

  return (
    <div className="container">
      <h1>Large File Upload System</h1>

      {!uploadId && status === 'idle' && (
        <>
          <div
            className={`upload-area ${isDragging ? 'dragging' : ''}`}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onClick={() => fileInputRef.current?.click()}
          >
            <p>📁 Drop a ZIP file here or click to select</p>
            <p style={{ fontSize: '14px', color: '#666', marginTop: '10px' }}>
              Supports files larger than 1GB with resumable uploads
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            onChange={handleFileInput}
          />

          <div style={{ marginTop: '30px', padding: '20px', background: '#f8f9fa', borderRadius: '6px' }}>
            <h3 style={{ marginBottom: '15px' }}>Resume Upload</h3>
            <div style={{ display: 'flex', gap: '10px' }}>
              <input
                type="text"
                placeholder="Enter Upload ID"
                value={resumeId}
                onChange={(e) => setResumeId(e.target.value)}
                style={{
                  flex: 1,
                  padding: '10px',
                  border: '1px solid #ddd',
                  borderRadius: '6px',
                  fontSize: '14px'
                }}
              />
              <button onClick={handleResume} disabled={!resumeId.trim()}>
                Resume
              </button>
            </div>
          </div>
        </>
      )}

      {uploadId && (
        <div className="progress-section">
          <div style={{ marginBottom: '20px' }}>
            <h2>{filename}</h2>
            <p style={{ color: '#666', fontSize: '14px' }}>
              Upload ID: <code>{uploadId}</code>
            </p>
          </div>

          <div className={`status ${getStatusClass()}`}>
            Status: {status.toUpperCase()}
          </div>

          <div className="progress-bar-container">
            <div
              className="progress-bar"
              style={{ width: `${progress}%` }}
            >
              {progress.toFixed(1)}%
            </div>
          </div>

          <div className="metrics">
            <div className="metric-card">
              <div className="metric-label">Upload Speed</div>
              <div className="metric-value">{speed} MB/s</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">Estimated Time</div>
              <div className="metric-value">{formatTime(eta)}</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">Chunks</div>
              <div className="metric-value">
                {Object.values(chunkStates).filter(s => s === 'success').length} / {Object.keys(chunkStates).length}
              </div>
            </div>
          </div>

          {Object.keys(chunkStates).length > 0 && (
            <div>
              <h3 style={{ marginBottom: '15px' }}>Chunk Status</h3>
              <div className="chunks-grid">
                {Object.entries(chunkStates).map(([index, state]) => (
                  <div
                    key={index}
                    className={`chunk-item chunk-${state}`}
                    title={`Chunk ${index}: ${state}`}
                  >
                    {index}
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="error-message">
              <strong>Error:</strong> {error}
            </div>
          )}

          {status === 'completed' && (
            <div className="info-section">
              <h3>Upload Completed!</h3>
              {finalHash && (
                <p style={{ marginTop: '10px' }}>
                  <strong>SHA-256 Hash:</strong> <code>{finalHash}</code>
                </p>
              )}
              {zipEntries.length > 0 && (
                <div style={{ marginTop: '15px' }}>
                  <strong>ZIP Contents ({zipEntries.length} entries):</strong>
                  <ul>
                    {zipEntries.map((entry, idx) => (
                      <li key={idx}>📄 {entry}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default App;
