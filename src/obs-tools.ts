// OBS tools for Ask AI and MCP: see the scenes, switch scene, show or hide a source and
// toggle mute. Only the scenes and sources you made in OBS; nothing is created, renamed
// or deleted there. Offered only when OBS is switched on in the profile, and only to
// whoever may build (the streamer, MCP apps, allowed mods); never to viewers' !ask.
import type { AiTool } from './ai-tools.ts';
import { obsState, setMute, setSourceVisible, switchScene } from './obs.ts';

export const OBS_TOOL_NAMES = ['get_obs_state', 'switch_obs_scene', 'set_obs_source_visible', 'toggle_obs_mute'];

export function obsTools(): AiTool[] {
  return [
    {
      name: 'get_obs_state',
      description:
        "What's in OBS right now: whether it's connected, the scene that's live, every scene with its sources (shown or hidden), audio sources (muted or not), and whether OBS is streaming or recording.",
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: async () => {
        const s = obsState();
        return {
          status: s.status,
          error: s.error || undefined,
          liveScene: s.current,
          previewScene: s.preview || undefined,
          scenes: s.scenes.map((sc) => ({ name: sc.name, sources: sc.sources.map((x) => ({ name: x.name, visible: x.visible })) })),
          audio: s.audio,
          streaming: s.streaming,
          recording: s.recording,
        };
      },
    },
    {
      name: 'switch_obs_scene',
      description: 'Switches the live scene in OBS to one of the streamer\'s scenes. A part of the name works if only one scene matches ("brb" finds "BRB Screen").',
      inputSchema: {
        type: 'object',
        properties: { scene: { type: 'string', description: 'The scene name.' } },
        required: ['scene'],
        additionalProperties: false,
      },
      run: async (a) => ({ done: `Switched OBS to "${await switchScene(a.scene)}".` }),
    },
    {
      name: 'set_obs_source_visible',
      description: 'Shows or hides a source in an OBS scene (the live scene when no scene is given), like the eye icon in OBS.',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'The source name.' },
          visible: { type: 'boolean', description: 'true to show it, false to hide it.' },
          scene: { type: 'string', description: 'The scene it is in (default: the live scene).' },
        },
        required: ['source', 'visible'],
        additionalProperties: false,
      },
      run: async (a) => {
        if (typeof a.visible !== 'boolean') throw new Error('Say whether to show (true) or hide (false) it.');
        const r = await setSourceVisible(a.source, a.visible, a.scene);
        return { done: `${a.visible ? 'Showing' : 'Hid'} "${r.source}" in "${r.scene}".` };
      },
    },
    {
      name: 'toggle_obs_mute',
      description: 'Mutes an OBS audio source if it is on, or unmutes it if it is muted (mic, game, music). Says which it is now.',
      inputSchema: {
        type: 'object',
        properties: { input: { type: 'string', description: 'The audio source name, e.g. the mic.' } },
        required: ['input'],
        additionalProperties: false,
      },
      run: async (a) => {
        const r = await setMute(a.input);
        return { done: `"${r.input}" is now ${r.muted ? 'muted' : 'unmuted'}.`, muted: r.muted };
      },
    },
  ];
}
