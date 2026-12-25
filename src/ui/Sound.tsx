import { useSyncExternalStore } from 'react';
import { getVolume, onVolume, setVolume } from '../audio/engine';

const useVolume = () => useSyncExternalStore(onVolume, getVolume);
let beforeMute = 0.7;

export function MuteButton() {
  const volume = useVolume();
  const toggle = () => {
    if (volume > 0) beforeMute = volume;
    setVolume(volume > 0 ? 0 : beforeMute);
  };
  return (
    <button className="hud-btn small-round" title={volume > 0 ? 'Mute' : 'Unmute'} aria-pressed={volume === 0} onClick={toggle}>
      {volume > 0 ? '🔊' : '🔇'}
    </button>
  );
}

export function VolumeRow() {
  const volume = useVolume();
  return (
    <label className="settings-row">
      <span>Sound volume</span>
      <span className="stepper">
        <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
        <b>{Math.round(volume * 100)}%</b>
      </span>
    </label>
  );
}
