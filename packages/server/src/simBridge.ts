/**
 * Lazy bridge to the sibling packages the server *uses* but does not own.
 *
 * These are loaded with dynamic `import()` and cached, for two reasons:
 *   1. `@mech/sim`, `@mech/content` and `@mech/ai` are built concurrently with
 *      this package; a static import would make every server module — including
 *      the pure ones under test — unloadable until they land.
 *   2. It gives one obvious place to see exactly which foreign symbols the
 *      server depends on. That list is the integration contract:
 *
 *        @mech/sim      resolveTurn, createMatch, hashState
 *        @mech/content  CONTENT
 *        @mech/ai       createBotController
 */
import type {
  ContentBundle,
  MatchSetup,
  MatchState,
  MechId,
  ResolveTurn,
  TurnCommand,
} from '@mech/sim';

export interface BotController {
  chooseCommand(state: MatchState, mechId: MechId, content: ContentBundle): TurnCommand;
}

interface SimModule {
  resolveTurn: ResolveTurn;
  createMatch: (setup: MatchSetup, content: ContentBundle) => MatchState;
  hashState: (state: MatchState) => number;
}

interface ContentModule {
  CONTENT: ContentBundle;
}

interface AiModule {
  createBotController: (tier: string) => BotController;
}

let sim: SimModule | null = null;
let content: ContentBundle | null = null;
let ai: AiModule | null = null;

/**
 * `@vite-ignore` + a non-literal specifier keeps the bundler from trying to
 * resolve these at transform time, which is what makes the pure modules in this
 * package loadable before the sibling packages exist. Once they land this can
 * become three plain static imports with no other change.
 */
const load = (specifier: string): Promise<unknown> => import(/* @vite-ignore */ specifier);

export async function initSim(): Promise<void> {
  if (!sim) sim = (await load('@mech/sim')) as SimModule;
  if (!content) content = ((await load('@mech/content')) as ContentModule).CONTENT;
  if (!ai) ai = (await load('@mech/ai')) as AiModule;
}

function assertReady<T>(v: T | null, name: string): T {
  if (v === null) {
    throw new Error(`${name} not initialised — call initSim() during boot.`);
  }
  return v;
}

export function getSim(): SimModule {
  return assertReady(sim, '@mech/sim');
}

export function getContent(): ContentBundle {
  return assertReady(content, '@mech/content');
}

export function getBotController(tier: string): BotController {
  return assertReady(ai, '@mech/ai').createBotController(tier);
}

/** Test seam: inject fakes without touching the real packages. */
export function __setBridge(overrides: {
  sim?: SimModule;
  content?: ContentBundle;
  ai?: AiModule;
}): void {
  if (overrides.sim) sim = overrides.sim;
  if (overrides.content) content = overrides.content;
  if (overrides.ai) ai = overrides.ai;
}
