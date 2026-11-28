import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import './styles/photobooth.css';
import './styles/retroCamera.css';
import './styles/vinylPlayer.css';
import './styles/together.css';
createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);