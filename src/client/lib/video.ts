import { serverUrl } from './server';

export interface VideoPass {
  url: string;
  token: string;
}

export class VideoPassError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Asks the game server for a pass into this room's video call. */
export async function getVideoPass(code: string, token: string): Promise<VideoPass> {
  const res = await fetch(serverUrl(`/api/rooms/${code}/video`), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: '{}',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new VideoPassError(json?.error?.code ?? 'video_failed', json?.error?.message ?? 'The video call could not start.');
  return json as VideoPass;
}
