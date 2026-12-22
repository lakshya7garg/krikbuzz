import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import { MatchWsClient, type WsConnectionStatus } from '../lib/wsClient';
import type {
  BallItem,
  BallMoment,
  ChatMessageItem,
  InningsSummaryItem,
  LeaderboardEntry,
  MatchInfo,
  MatchStateResponse,
  Scoreboard,
} from '../types/api';

const MAX_FEED_BALLS = 60;
const MOMENT_DURATION_MS = 1500;

export function useMatchStream(
  matchId: string,
  onMoment?: (moment: Exclude<BallMoment, 'none'>) => void,
) {
  const [match, setMatch] = useState<MatchInfo | null>(null);
  const [cycle, setCycle] = useState<number>(1);
  const [scoreboard, setScoreboard] = useState<Scoreboard | null>(null);
  const [openPrediction, setOpenPrediction] = useState<{ innings: 1 | 2; over: number } | null>(null);
  const [lockedOver, setLockedOver] = useState<{ innings: 1 | 2; over: number } | null>(null);
  const [balls, setBalls] = useState<BallItem[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [activeMoment, setActiveMoment] = useState<BallMoment>('none');
  const [reloadNonce, setReloadNonce] = useState(0);

  const wsRef = useRef<MatchWsClient | null>(null);
  const momentTimerRef = useRef<number | null>(null);
  const onMomentRef = useRef(onMoment);
  onMomentRef.current = onMoment;

  const triggerMoment = useCallback((moment: Exclude<BallMoment, 'none'>) => {
    setActiveMoment(moment);
    onMomentRef.current?.(moment);
    if (momentTimerRef.current !== null) {
      window.clearTimeout(momentTimerRef.current);
    }
    momentTimerRef.current = window.setTimeout(() => {
      setActiveMoment('none');
      momentTimerRef.current = null;
    }, MOMENT_DURATION_MS);
  }, []);

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const [state, ballsRes, lbRes, chatRes] = await Promise.all([
          apiFetch<MatchStateResponse>(`/api/matches/${encodeURIComponent(matchId)}/state`),
          apiFetch<{ balls: BallItem[] }>(`/api/matches/${encodeURIComponent(matchId)}/balls?since=0`),
          apiFetch<{ leaderboard: LeaderboardEntry[] }>(
            `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
          ).catch(() => ({ leaderboard: [] })),
          apiFetch<{ messages: ChatMessageItem[] }>(
            `/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`,
          ).catch(() => ({ messages: [] })),
        ]);

        if (!active) return;

        setMatch(state.match);
        setCycle(state.cycle);
        setScoreboard(state.scoreboard);
        setOpenPrediction(state.openPrediction);
        setSummaries(state.summaries ?? []);
        setLeaderboard(lbRes.leaderboard);
        setChatMessages(chatRes.messages);

        const initialBalls = ballsRes.balls.slice(-MAX_FEED_BALLS).reverse();
        setBalls(initialBalls);
        setLoading(false);

        const client = new MatchWsClient({
          matchId,
          initialLastSeq: state.lastPublishedSeq,
          onStatusChange: (status) => {
            if (active) setWsStatus(status);
          },
          onMessage: (msg) => {
            if (!active) return;

            if (msg.type === 'ball') {
              setBalls((prev) => {
                if (prev.some((b) => b.seq === msg.seq)) return prev;
                return [msg, ...prev].slice(0, MAX_FEED_BALLS);
              });
              if (msg.scoreboard) {
                setScoreboard(msg.scoreboard);
                // Advance openPrediction window when a new ball lands
                const sb = msg.scoreboard;
                if (!sb.isMatchComplete && !sb.isInningsComplete) {
                  const nextOver = msg.over + 1;
                  setOpenPrediction(
                    nextOver <= (state.match.oversLimit || 20)
                      ? { innings: sb.innings, over: nextOver }
                      : sb.innings === 1
                        ? { innings: 2, over: 1 }
                        : { innings: 1, over: 1 },
                  );
                } else if (sb.isInningsComplete) {
                  setOpenPrediction(sb.innings === 1 ? { innings: 2, over: 1 } : { innings: 1, over: 1 });
                }
              }
              setCycle(msg.cycle);

              // Do NOT replay animations during a replay burst
              if (!msg.isReplay && msg.moment !== 'none') {
                triggerMoment(msg.moment);
              }
            } else if (msg.type === 'commentary') {
              // Upgrade template line in place without reordering
              setBalls((prev) =>
                prev.map((b) =>
                  b.seq === msg.seq
                    ? { ...b, commentary: msg.text, commentaryStatus: 'ai' }
                    : b,
                ),
              );
            } else if (msg.type === 'scoreboard') {
              setScoreboard(msg.scoreboard);
              setOpenPrediction(msg.openPrediction);
              setCycle(msg.cycle);
            } else if (msg.type === 'prediction_locked') {
              setLockedOver({ innings: msg.innings, over: msg.over });
            } else if (msg.type === 'leaderboard') {
              setLeaderboard(msg.leaderboard);
            } else if (msg.type === 'chat') {
              setChatMessages((prev) => {
                if (prev.some((m) => m.id === msg.id)) return prev;
                return [...prev, msg].slice(-100);
              });
            } else if (msg.type === 'innings_summary') {
              setSummaries((prev) => {
                if (prev.some((s) => s.cycle === msg.cycle && s.innings === msg.innings)) {
                  return prev;
                }
                return [msg, ...prev].slice(0, 6);
              });
            } else if (msg.type === 'cycle_started') {
              setCycle(msg.cycle);
              setLockedOver(null);
            }
          },
        });

        wsRef.current = client;
        client.connect();
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load match.');
        setLoading(false);
      }
    })();

    return () => {
      active = false;
      wsRef.current?.close();
      wsRef.current = null;
      if (momentTimerRef.current !== null) {
        window.clearTimeout(momentTimerRef.current);
      }
    };
  }, [matchId, reloadNonce, triggerMoment]);

  return {
    match,
    cycle,
    scoreboard,
    openPrediction,
    lockedOver,
    balls,
    leaderboard,
    chatMessages,
    summaries,
    loading,
    error,
    wsStatus,
    activeMoment,
    retry,
  };
}
