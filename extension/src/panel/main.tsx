import { render } from 'preact';
import { App } from './app';
import './theme.css';

const root = document.getElementById('root');
if (!root) throw new Error('Tracely panel: #root is missing');
render(<App />, root);
