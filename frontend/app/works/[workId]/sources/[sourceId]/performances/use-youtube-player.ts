"use client";

import { useEffect, useRef, useState } from "react";
import {
  loadYoutubeApi,
  youtubeErrorText,
  YT_STATE,
  type YoutubePlayer,
} from "../../../../../lib/performance-sync/youtube-player";

type Video = { videoId: string; startSec?: number };

/** One YouTube player in `mount`, created for the first video and switched between videos after that. */
export function useYoutubePlayer(mount: React.RefObject<HTMLDivElement>, video: Video | null) {
  const playerRef = useRef<YoutubePlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(video);
  latest.current = video;
  const loadedId = useRef<string | null>(null);
  const hasVideo = video !== null;

  useEffect(() => {
    const element = mount.current;
    const initial = latest.current;
    if (!element || !hasVideo || !initial) return;
    let disposed = false;
    loadYoutubeApi()
      .then((YT) => {
        if (disposed) return;
        const target = document.createElement("div");
        element.replaceChildren(target);
        loadedId.current = initial.videoId;
        playerRef.current = new YT.Player(target, {
          host: "https://www.youtube-nocookie.com",
          videoId: initial.videoId,
          width: "100%",
          height: "100%",
          playerVars: {
            rel: 0,
            playsinline: 1,
            ...(initial.startSec ? { start: Math.floor(initial.startSec) } : {}),
          },
          events: {
            onReady: () => !disposed && setReady(true),
            onStateChange: (event) => {
              if (disposed) return;
              setPlaying(event.data === YT_STATE.PLAYING);
              if (event.data === YT_STATE.PLAYING) setError(null);
            },
            onError: (event) => !disposed && setError(youtubeErrorText(event.data)),
          },
        });
      })
      .catch((e: Error) => !disposed && setError(e.message));
    return () => {
      disposed = true;
      playerRef.current?.destroy();
      playerRef.current = null;
      loadedId.current = null;
      setReady(false);
    };
  }, [mount, hasVideo]);

  const videoId = video?.videoId;
  const startSec = video?.startSec;
  useEffect(() => {
    if (!ready || !videoId || videoId === loadedId.current) return;
    loadedId.current = videoId;
    setError(null);
    playerRef.current?.cueVideoById({ videoId, ...(startSec ? { startSeconds: startSec } : {}) });
  }, [ready, videoId, startSec]);

  return { playerRef, ready, playing, error };
}
