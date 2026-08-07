import { useStore } from '../store';
import { Screen } from './_ui/Chrome';
import { Banner, Button, Chip, Plate } from './_ui/kit';
import { SCENARIOS, scenarioSetup } from './_ui/matchSetup';

export function ProvingGroundsScreen() {
  const content = useStore((s) => s.content);
  const draftLoadout = useStore((s) => s.draftLoadout);
  const startLocalMatch = useStore((s) => s.startLocalMatch);
  const go = useStore((s) => s.go);

  function launch(id: string) {
    if (!content || !draftLoadout) return;
    const scenario = SCENARIOS.find((s) => s.id === id);
    if (!scenario) return;
    const setup = scenarioSetup(content, scenario, draftLoadout);
    void startLocalMatch(setup, `Proving Grounds — ${scenario.title}`, 'proving');
  }

  return (
    <Screen eyebrow="Tutorial campaign" title="Proving Grounds" onBack={() => go('hangar')}>
      {!draftLoadout && (
        <Banner tone="warn">Fit a loadout in the hangar bay first — scenarios use your current build.</Banner>
      )}
      <div className="scenario-grid">
        {SCENARIOS.map((s) => (
          <Plate key={s.id} index={s.index} title={s.title} className="scenario-card">
            <div className="stack stack--sm">
              <Chip tone="amber">{s.system}</Chip>
              <p className="u-dim">{s.blurb}</p>
              <div className="row row--between" style={{ marginTop: 'var(--s2)' }}>
                <span className="u-tiny u-dim u-stencil">vs {s.aiTier} AI</span>
                <Button variant="primary" size="sm" disabled={!draftLoadout} onClick={() => launch(s.id)}>
                  Launch
                </Button>
              </div>
            </div>
          </Plate>
        ))}
      </div>
    </Screen>
  );
}
