import { memo, useEffect, useRef } from 'react'

// Two offset contour layers form the backdrop, independent of the plotted samples.
export const SignalField = memo(function SignalField({ motion }: { motion: boolean }) {
  const light = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!motion) return
    const enabled = matchMedia('(pointer: fine) and (prefers-reduced-motion: no-preference)')
    function move(e: PointerEvent) {
      if (enabled.matches && light.current) light.current.style.translate = `${e.clientX}px ${e.clientY}px`
    }
    window.addEventListener('pointermove', move)
    return () => window.removeEventListener('pointermove', move)
  }, [motion])
  return <div className="signalField" aria-hidden="true">
    <div className="ambient" />
    <div className="pointerLight" ref={light} />
    <svg viewBox="0 0 1440 600" preserveAspectRatio="none">
    <defs>
      <linearGradient id="filament">
        <stop stopColor="#13706b" stopOpacity=".65"/><stop offset=".36" stopColor="#139e93" stopOpacity=".12"/>
        <stop offset=".68" stopColor="#42fbc5"/><stop offset=".88" stopColor="#2fadb5"/>
        <stop offset="1" stopColor="#70baff"/>
      </linearGradient>
    </defs>
    <g className="current" id="ridge" fill="none" stroke="url(#filament)">
      {Array.from({ length: 52 }, (_, n) => <path key={n} opacity={.15 + .42 * (1 - n/52)}
        d={`M-160 ${250+n*6} C260 ${-180+n*7} 480 ${490-n*6} 820 ${149+n*1.7} S1120 ${330-n*6} 1630 ${-90+n*5}`}/>)}
    </g>
    <g className="undertow" fill="none" stroke="url(#filament)" opacity=".19">
      {Array.from({ length: 30 }, (_, n) => <path key={n}
        d={`M-100 ${580-n*8} Q230 ${-120+n*11} 690 ${235-n*3} T1580 ${245+n*11}`}/>)}
    </g>
    </svg>
    <svg className="lowTide" viewBox="0 0 1440 600" preserveAspectRatio="none">
      <use href="#ridge" />
    </svg>
  </div>
})
