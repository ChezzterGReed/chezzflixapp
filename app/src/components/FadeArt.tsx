import { useArtStack } from '../lib/artStack'

/** A big picture that fades to the next one only when the next one is ready to show. */
export function FadeArt({ src, className = '' }: { src: string; className?: string }) {
  return <>{useArtStack(src).map((s) => (
    <div key={s} className="m-fade absolute inset-0 bg-bg" style={{ animationDuration: '.6s' }}>
      {s && <img src={s} alt="" decoding="sync" draggable={false} className={`absolute inset-0 size-full object-cover ${className}`} />}
    </div>
  ))}</>
}
