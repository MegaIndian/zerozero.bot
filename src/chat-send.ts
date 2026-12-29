// Manual posts from the main chat composer. Destinations always come from
// the active profile and connected stream, never from arbitrary channel IDs.
import { findBanned } from './banned-words.ts';
import { bot, hasScope, helix, signedInUser } from './twitch-auth.ts';
import { normalizeTwitchChannel } from './twitch.ts';
import { youtube, youtubeAuthState } from './google-auth.ts';
import { activeProfile } from './profiles.ts';
import { featureOn } from './settings.ts';
import type { StatusEvent } from './types.ts';

const services = {
  main: { signedInUser, hasScope, helix },
  bot: { signedInUser: bot.signedInUser, hasScope: bot.hasScope, helix: bot.helix },
  youtube, youtubeAuthState,
  stillActive: (profile: string) => activeProfile().id === profile && featureOn('chatTools'),
};

export async function chatSend(
  body: any,
  settings: { twitchChannel: string; youtubeChannel: string },
  youtubeStatus: StatusEvent | undefined,
  profile: string,
  api = services,
) {
  if (body?.profile !== profile) throw new Error('Your profile changed. Reopen chat before sending.');
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message || /[\u0000-\u001f\u007f]/.test(message)) throw new Error('Write a single line of chat.');
  if (findBanned(message)) throw new Error('Not sent. Your message includes a word on the banned list.');
  if (body.platform === 'twitch') {
    if (message.length > 500) throw new Error('Twitch chat allows up to 500 characters.');
    const owner = api.main.signedInUser();
    if (!owner || normalizeTwitchChannel(settings.twitchChannel) !== owner.login)
      throw new Error('Connect the Twitch account that owns your configured channel.');
    if (body.role !== 'main' && body.role !== 'bot') throw new Error('Choose a Twitch sender.');
    const sender = body.role === 'bot' ? api.bot : api.main;
    const user = sender.signedInUser();
    if (!user || body.sender !== user.login || body.destination !== owner.login)
      throw new Error('Your Twitch account or channel changed. Check the chat destination.');
    if (!sender.hasScope('user:write:chat')) throw new Error('Reconnect this Twitch account to allow chat messages.');
    const parent = body.replyTo;
    if (parent !== undefined && (typeof parent !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(parent)))
      throw new Error('Choose a regular Twitch message to reply to.');
    const result = await sender.helix('POST', '/chat/messages', {
      broadcaster_id: owner.userId,
      sender_id: user.userId,
      message,
      ...(parent ? { reply_parent_message_id: parent } : {}),
    });
    const sent = result?.data?.[0];
    if (sent?.is_sent !== true) throw new Error(sent?.drop_reason?.message || 'Twitch did not confirm delivery. Check chat before retrying.');
    return { sent: true, id: sent.message_id };
  }

  if (body.platform !== 'youtube') throw new Error('Choose Twitch or YouTube.');
  if (message.length > 200) throw new Error('YouTube chat allows up to 200 characters.');
  if (body.replyTo !== undefined) throw new Error('Use an @mention to reply on YouTube.');
  const auth = api.youtubeAuthState();
  if (auth.status !== 'signed-in' || !auth.channel || body.sender !== auth.channel)
    throw new Error('Connect your YouTube channel in Stream first.');
  const video = youtubeStatus?.state === 'connected' && /^video ([\w-]{11})$/.exec(youtubeStatus.detail)?.[1];
  if (!settings.youtubeChannel || !video || video !== body.destination) throw new Error('Wait for your YouTube live chat to connect.');
  // A creator can have multiple simultaneous broadcasts. Never pick the first
  // one or send to a different stream simply because it became active.
  const list = await api.youtube('GET', '/liveBroadcasts?part=snippet&broadcastStatus=active&broadcastType=all&maxResults=50');
  const liveChatId = list.items?.find((item: { id: string }) => item.id === video)?.snippet?.liveChatId;
  if (!liveChatId) throw new Error('This video is not an active broadcast of your signed-in YouTube channel.');
  if (!api.stillActive(profile) || api.youtubeAuthState() !== auth) throw new Error('Your profile or account changed. Check chat before sending.');
  const result = await api.youtube('POST', '/liveChat/messages?part=snippet', {
    snippet: { liveChatId, type: 'textMessageEvent', textMessageDetails: { messageText: message } },
  });
  if (!result?.id) throw new Error('YouTube did not confirm delivery. Check chat before retrying.');
  return { sent: true, id: result.id };
}
