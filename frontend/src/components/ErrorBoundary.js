import React from 'react';
import { getTranslations } from '../config/translations';
import { getCurrentLanguage } from '../utils/language';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
    this.setState({ error, errorInfo });
  }

  render() {
    if (this.state.hasError) {
      const t = getTranslations(getCurrentLanguage());
      return (
        <div style={{
          padding: '20px',
          margin: '20px',
          backgroundColor: '#fee',
          border: '2px solid #f00',
          borderRadius: '8px',
          fontFamily: 'monospace'
        }}>
          <h1 style={{ color: '#d00' }}>{t.errBoundaryTitle || 'Something went wrong'}</h1>
          <details style={{ whiteSpace: 'pre-wrap', marginTop: '20px' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 'bold', marginBottom: '10px' }}>
              {t.errBoundaryDetails || 'Click for error details'}
            </summary>
            <p><strong>{t.errBoundaryError || 'Error:'}</strong> {this.state.error && this.state.error.toString()}</p>
            <p><strong>{t.errBoundaryStack || 'Stack:'}</strong></p>
            <pre>{this.state.errorInfo && this.state.errorInfo.componentStack}</pre>
            <p><strong>{t.errBoundaryFullError || 'Full Error:'}</strong></p>
            <pre>{this.state.error && this.state.error.stack}</pre>
          </details>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
