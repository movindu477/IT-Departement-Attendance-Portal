import { Component } from 'react';

/**
 * Error boundary around a lazily loaded three.js scene: if the chunk fails to
 * download or the scene throws, render `fallback` instead of crashing the page.
 */
class SceneBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.warn(`${this.props.name || '3D scene'} unavailable:`, error?.message || error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default SceneBoundary;
