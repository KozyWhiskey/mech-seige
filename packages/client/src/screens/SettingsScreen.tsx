import { useEffect, useState } from 'react';
import { BIND_LABELS, useStore } from '../store';
import type { BindAction } from '../store';
import { keyLabel } from '../hooks/useKeybinds';
import { Screen } from './_ui/Chrome';
import { Banner, Button, Chip, Plate } from './_ui/kit';
import { Slider, TextField, Toggle } from './_ui/fields';

export function SettingsScreen() {
  const profile = useStore((s) => s.profile);
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const rebind = useStore((s) => s.rebind);
  const resetBinds = useStore((s) => s.resetBinds);
  const logOut = useStore((s) => s.logOut);
  const upgradeGuest = useStore((s) => s.upgradeGuest);
  const authBusy = useStore((s) => s.authBusy);
  const authError = useStore((s) => s.authError);
  const clearAuthError = useStore((s) => s.clearAuthError);
  const go = useStore((s) => s.go);

  const [listening, setListening] = useState<BindAction | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');

  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.code === 'Escape') {
        setListening(null);
        return;
      }
      rebind(listening, e.code);
      setListening(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening, rebind]);

  async function submitUpgrade(e: React.FormEvent) {
    e.preventDefault();
    const ok = await upgradeGuest(email.trim(), password, displayName.trim());
    if (ok) setUpgradeOpen(false);
  }

  return (
    <Screen eyebrow="Configuration" title="Settings" onBack={() => go('hangar')}>
      <div className="settings">
        <Plate index="AUD" title="Audio">
          <div className="stack">
            <Slider
              label="Master volume"
              value={settings.masterVolume}
              onChange={(v) => setSetting('masterVolume', v)}
            />
            <Slider
              label="SFX volume"
              value={settings.sfxVolume}
              onChange={(v) => setSetting('sfxVolume', v)}
            />
            <Slider
              label="Music volume"
              value={settings.musicVolume}
              onChange={(v) => setSetting('musicVolume', v)}
            />
          </div>
        </Plate>

        <Plate index="GFX" title="Combat playback">
          <div className="stack">
            <Slider
              label="Animation speed"
              value={settings.animationSpeed}
              min={0.5}
              max={4}
              step={0.25}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => setSetting('animationSpeed', v)}
            />
            <Slider
              label="AI turn speed multiplier"
              value={settings.aiSpeed}
              min={0.5}
              max={4}
              step={0.25}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => setSetting('aiSpeed', v)}
            />
            <Toggle
              label="Colorblind-safe palette"
              hint="Swaps red/green cues for a blue/orange scheme that survives all common deficiencies."
              checked={settings.colorblindSafe}
              onChange={(v) => setSetting('colorblindSafe', v)}
            />
            <Toggle
              label="Scanlines"
              checked={settings.scanlines}
              onChange={(v) => setSetting('scanlines', v)}
            />
            <Toggle
              label="Screen shake"
              checked={settings.screenShake}
              onChange={(v) => setSetting('screenShake', v)}
            />
            <Toggle
              label="Trajectory ghost"
              hint="Shows a faint preview of your shot's arc while aiming."
              checked={settings.showTrajectoryGhost}
              onChange={(v) => setSetting('showTrajectoryGhost', v)}
            />
          </div>
        </Plate>

        <Plate
          index="KEY"
          title="Keybinds"
          actions={
            <Button size="sm" variant="ghost" onClick={resetBinds}>
              Reset to defaults
            </Button>
          }
          className="settings__binds"
        >
          <ul className="bindlist">
            {(Object.keys(BIND_LABELS) as BindAction[]).map((action) => (
              <li key={action} className="bindlist__row">
                <span className="u-grow">{BIND_LABELS[action]}</span>
                <button
                  type="button"
                  className="bindkey"
                  data-listening={listening === action}
                  onClick={() => setListening(action)}
                >
                  {listening === action ? 'Press a key…' : keyLabel(settings.binds[action])}
                </button>
              </li>
            ))}
          </ul>
        </Plate>

        <Plate index="ACC" title="Account">
          <div className="stack">
            <div className="row row--between row--wrap">
              <div>
                <p className="u-stencil">{profile?.displayName}</p>
                <p className="u-tiny u-dim">{profile?.isGuest ? 'Guest account — progress lives in this browser.' : 'Verified account.'}</p>
              </div>
              {profile?.isGuest && (
                <Chip tone="amber">Guest</Chip>
              )}
            </div>
            {profile?.isGuest && (
              <Button variant="primary" onClick={() => setUpgradeOpen((v) => !v)}>
                {upgradeOpen ? 'Cancel upgrade' : 'Upgrade to full account'}
              </Button>
            )}
            {upgradeOpen && (
              <form className="stack" onSubmit={submitUpgrade}>
                {authError && <Banner code={authError.code}>{authError.message}</Banner>}
                <TextField
                  label="Callsign"
                  value={displayName}
                  maxLength={20}
                  onChange={(e) => setDisplayName(e.target.value)}
                  error={authError?.fields?.displayName}
                />
                <TextField
                  label="Email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  error={authError?.fields?.email}
                />
                <TextField
                  label="Password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  error={authError?.fields?.password}
                />
                <Button type="submit" variant="primary" disabled={authBusy}>
                  {authBusy ? 'Working…' : 'Create account'}
                </Button>
              </form>
            )}
            <Button
              variant="danger"
              onClick={() => {
                clearAuthError();
                logOut();
              }}
            >
              Log out
            </Button>
          </div>
        </Plate>
      </div>
    </Screen>
  );
}
