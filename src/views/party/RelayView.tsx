import { useEffect, useRef, useState } from "react";
import type {
  DrawPoint,
  DrawStroke,
  RelayChain,
  RelayNode,
  RelayView,
} from "../../../shared/protocol";
import { store, useAppState } from "../../store";
import { fmtClock, PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

const PAD_W = 1000;
const PAD_H = 750;
const COLORS = ["#1e293b", "#ef4444", "#f59e0b", "#3ee08f"];

export function RelayGameView({ view }: { view: RelayView }) {
  const state = useAppState();
  const room = state.room;
  const you = state.you;
  const now = useNow(state.serverOffset);
  const [word, setWord] = useState("");
  const [guess, setGuess] = useState("");

  if (!room || !you) return null;
  const { isHost, isScreen } = viewerOf(room, you);
  const remaining = Math.max(0, view.deadline - now);
  const submitted = view.submittedIds.includes(you.id);
  const voted = view.votedIds.includes(you.id);

  if (view.phase === "ended") {
    return (
      <PartyEnded
        outcome={view.outcome}
        players={view.players}
        isHost={isHost}
        emoji="🧵"
        subtitle="最搞笑的一条链获胜"
      >
        <div className="relay-vote-list" style={{ marginTop: 14 }}>
          {(view.chains ?? []).map((chain) => (
            <div className="relay-vote-row" key={chain.id}>
              <span>{chainLabel(view, chain)}</span>
              <b>{view.voteTally.find((row) => row.chainId === chain.id)?.votes ?? 0} 票</b>
            </div>
          ))}
        </div>
      </PartyEnded>
    );
  }

  return (
    <div className={`party${isScreen ? " screen-mode" : " phone-mode"}`}>
      <PartyBar room={room} conn={state.conn} isScreen={isScreen} isHost={isHost} />

      <main className="party-main">
        <div className="party-row">
          <span className="party-pill">
            {view.phase === "write"
              ? "写词"
              : view.phase === "step"
                ? `第 ${view.stepIndex + 1} 步 / 共 ${view.totalSteps} 步`
                : view.phase === "reveal"
                  ? `揭晓 ${view.revealIndex + 1} / ${view.chainCount}`
                  : "投票"}
          </span>
          <span className={`party-pill${view.phase === "step" ? " accent" : ""}`}>
            {view.phase === "write"
              ? "起手"
              : view.phase === "step"
                ? view.task === "draw"
                  ? "画"
                  : "猜"
                : view.phase === "reveal"
                  ? "看跑偏"
                  : "选最搞笑"}
          </span>
          <span className="party-pill">{fmtClock(remaining)}</span>
          {view.phase === "step" && (
            <span className="party-pill">
              已交 {view.submittedIds.length} / {view.players.length}
            </span>
          )}
        </div>

        {view.phase === "write" && (
          <WriteWord
            word={word}
            setWord={setWord}
            submitted={submitted}
            enabled={!isScreen && !submitted}
          />
        )}

        {view.phase === "step" && (
          <>
            <div className="party-hint">
              {view.task === "draw" ? "把上一手画出来；画完点「交卷」" : "看这张画，写下你猜的词"}
            </div>
            <StepPrompt view={view} />
            {!isScreen && !submitted && (
              <StepInput view={view} guess={guess} setGuess={setGuess} submitted={submitted} />
            )}
            {!isScreen && submitted && <div className="party-hint">已交卷，等其他人</div>}
          </>
        )}

        {view.phase === "reveal" && view.reveal && (
          <ChainView chain={view.reveal} players={view.players} highlight />
        )}

        {view.phase === "vote" && (
          <>
            <div className="party-hint">投票选「最搞笑的一条链」，不能投自己作为开头的那条</div>
            <div className="relay-vote-list">
              {(view.chains ?? []).map((chain) => (
                <div className="relay-vote-row" key={chain.id}>
                  <ChainMini chain={chain} players={view.players} />
                  {isScreen ? (
                    <b>{view.voteTally.find((row) => row.chainId === chain.id)?.votes ?? 0} 票</b>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-mini"
                      disabled={voted || chain.ownerId === you.id}
                      onClick={() => {
                        store.gameAction({ type: "vote", chainId: chain.id });
                      }}
                    >
                      {voted ? "已投" : chain.ownerId === you.id ? "自己的链" : "投这条"}
                    </button>
                  )}
                </div>
              ))}
            </div>
            {voted && <div className="party-hint">已投票，等其他人</div>}
          </>
        )}
      </main>
    </div>
  );
}

function WriteWord({
  word,
  setWord,
  submitted,
  enabled,
}: {
  word: string;
  setWord: (value: string) => void;
  submitted: boolean;
  enabled: boolean;
}) {
  return (
    <>
      <div className="party-hint">先写一个词（2–12 字），它会成为你这条链的起点。</div>
      <div className="tt-input">
        <span className="tt-letter">词</span>
        <input
          className="input tt-textarea"
          maxLength={12}
          placeholder="例如：火锅"
          value={word}
          disabled={!enabled}
          onChange={(event) => setWord(event.target.value)}
        />
      </div>
      <div className="party-vote-bar">
        <button
          className="btn btn-primary"
          disabled={!enabled || word.trim().length === 0}
          onClick={() => store.gameAction({ type: "word", text: word.trim() })}
        >
          {submitted ? "已提交" : "交卷"}
        </button>
      </div>
    </>
  );
}

function StepPrompt({ view }: { view: RelayView }) {
  const prompt = view.prompt;
  if (!prompt) return <div className="party-hint">等待题目…</div>;
  if (prompt.kind === "word") {
    return <div className="relay-prompt-word">{prompt.text}</div>;
  }
  return (
    <div className="relay-prompt-draw">
      <StrokeSvg strokes={prompt.strokes ?? []} />
    </div>
  );
}

function StepInput({
  view,
  guess,
  setGuess,
  submitted,
}: {
  view: RelayView;
  guess: string;
  setGuess: (value: string) => void;
  submitted: boolean;
}) {
  if (view.task === "draw") {
    return <RelayPad submitted={submitted} />;
  }
  return (
    <>
      <div className="tt-input">
        <span className="tt-letter">猜</span>
        <input
          className="input tt-textarea"
          maxLength={20}
          placeholder="写下你的猜测"
          value={guess}
          disabled={submitted}
          onChange={(event) => setGuess(event.target.value)}
        />
      </div>
      <div className="party-vote-bar">
        <button
          className="btn btn-primary"
          disabled={submitted || guess.trim().length === 0}
          onClick={() => store.gameAction({ type: "guess", text: guess.trim() })}
        >
          交卷
        </button>
      </div>
    </>
  );
}

/** 画板：本地即时画，抬笔把这一笔发给服务端 */
function RelayPad({ submitted }: { submitted: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const strokeId = useRef("");
  const points = useRef<DrawPoint[]>([]);
  const [color, setColor] = useState(COLORS[0]);
  const [pending, setPending] = useState(false);
  const lastPoint = useRef<DrawPoint | null>(null);
  const sentAny = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#f4f7fa";
    ctx.fillRect(0, 0, PAD_W, PAD_H);
  }, []);

  function toPoint(event: React.PointerEvent<HTMLCanvasElement>): DrawPoint {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  }

  function drawSegment(from: DrawPoint | null, point: DrawPoint) {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 8;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (from) ctx.moveTo(from.x * PAD_W, from.y * PAD_H);
    else ctx.moveTo(point.x * PAD_W, point.y * PAD_H);
    ctx.lineTo(point.x * PAD_W, point.y * PAD_H);
    ctx.stroke();
  }

  function flush(start: boolean) {
    if (points.current.length === 0) return;
    store.gameAction({
      type: "stroke",
      strokeId: strokeId.current,
      points: points.current.slice(0, 200),
      color,
      width: 8,
      start,
    });
    points.current = [];
    sentAny.current = true;
    setPending(true);
  }

  return (
    <div className="relay-pad-wrap">
      <div className="party-row">
        {COLORS.map((swatch) => (
          <button
            key={swatch}
            type="button"
            className={`relay-swatch${color === swatch ? " on" : ""}`}
            style={{ background: swatch }}
            onClick={() => setColor(swatch)}
          />
        ))}
        <span className="spacer" style={{ marginLeft: "auto" }} />
        <span className="party-hint">画完点下面的「交卷」</span>
      </div>
      <canvas
        ref={canvasRef}
        width={PAD_W}
        height={PAD_H}
        className="relay-pad"
        style={{ opacity: submitted ? 0.6 : 1 }}
        onPointerDown={(event) => {
          if (submitted) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drawing.current = true;
          strokeId.current = `s${Date.now().toString(36)}`;
          points.current = [toPoint(event)];
          lastPoint.current = points.current[0];
          sentAny.current = false;
          drawSegment(null, points.current[0]);
        }}
        onPointerMove={(event) => {
          if (!drawing.current || submitted) return;
          const point = toPoint(event);
          points.current.push(point);
          drawSegment(lastPoint.current, point);
          lastPoint.current = point;
          if (points.current.length >= 150) flush(false);
        }}
        onPointerUp={() => {
          if (!drawing.current) return;
          drawing.current = false;
          flush(!sentAny.current);
        }}
        onPointerCancel={() => {
          drawing.current = false;
          flush(!sentAny.current);
        }}
      />
      {!submitted && (
        <div className="party-vote-bar">
          <button
            className="btn btn-primary"
            disabled={!pending}
            onClick={() => store.gameAction({ type: "submit" })}
          >
            交卷
          </button>
        </div>
      )}
    </div>
  );
}

function StrokeSvg({ strokes }: { strokes: DrawStroke[] }) {
  return (
    <svg viewBox={`0 0 ${PAD_W} ${PAD_H}`} className="relay-svg" role="img" aria-label="这一手的画">
      <rect width={PAD_W} height={PAD_H} fill="#f4f7fa" />
      {strokes.map((stroke) => (
        <polyline
          key={stroke.id}
          points={stroke.points.map((point) => `${point.x * PAD_W},${point.y * PAD_H}`).join(" ")}
          fill="none"
          stroke={stroke.color}
          strokeWidth={stroke.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

function NodeView({ node, ownerName }: { node: RelayNode; ownerName: string }) {
  return (
    <div className="relay-node">
      <div className="relay-node-cap">
        {ownerName} · {node.kind === "word" ? "写" : node.kind === "draw" ? "画" : "猜"}
        {node.timeout ? "（超时）" : ""}
      </div>
      {node.kind === "draw" ? (
        <div className="relay-node-draw">
          <StrokeSvg strokes={node.strokes ?? []} />
        </div>
      ) : (
        <div className="relay-node-text">{node.text}</div>
      )}
    </div>
  );
}

function ChainView({
  chain,
  players,
  highlight = false,
}: {
  chain: RelayChain;
  players: RelayView["players"];
  highlight?: boolean;
}) {
  const name = (id: string) => players.find((player) => player.id === id)?.name ?? "";
  return (
    <div className={`relay-chain${highlight ? " highlight" : ""}`}>
      {chain.nodes.map((node, index) => (
        <NodeView key={`${node.kind}-${index}`} node={node} ownerName={name(node.ownerId)} />
      ))}
    </div>
  );
}

function ChainMini({ chain, players }: { chain: RelayChain; players: RelayView["players"] }) {
  const owner = players.find((player) => player.id === chain.ownerId);
  const first = chain.nodes[0];
  const last = chain.nodes[chain.nodes.length - 1];
  return (
    <div className="relay-mini">
      <span className="party-avatar sm">{owner?.avatar.text}</span>
      <span className="relay-mini-text">
        {owner?.name}：{first?.text ?? ""} → {last?.text ?? "（画）"}
      </span>
    </div>
  );
}

function chainLabel(view: RelayView, chain: RelayChain) {
  const owner = view.players.find((player) => player.id === chain.ownerId);
  return `${owner?.name ?? ""} 的链`;
}
