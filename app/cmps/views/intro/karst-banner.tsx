import { ArrowUpRight, Github } from 'lucide-react'
import { useMediaQuery } from '../../../hooks/use-media-query'
import { useShallowState } from '../../../store'
import { up } from '../../../utils/mq'

const offsets = Array.from({ length: 32 }, (_, i) => i - 16)

export function KarstBanner() {
  const phone = useShallowState(
    (state) => state.ua.getDevice().type === 'mobile',
  )
  const desktop = useMediaQuery(up('md')) && !phone
  const animate = useMediaQuery(
    '(min-height: 640px) and (prefers-reduced-motion: no-preference)',
  )

  return (
    <aside
      aria-label='Karst'
      className='relative isolate flex w-full max-w-[760px] shrink-0 items-center justify-between gap-4 overflow-hidden rounded-2xl border border-[#cbf887]/15 bg-linear-to-r from-[#0b2020] to-[#184739] p-4 text-[#f5f9ec] md:px-6'
    >
      <svg
        aria-hidden='true'
        className='-z-10 pointer-events-none absolute inset-y-0 right-0 h-full w-2/3 opacity-30 [mask-image:linear-gradient(to_right,transparent,#000)]'
        viewBox='0 0 480 180'
        preserveAspectRatio='none'
        fill='none'
        stroke='#b4eb84'
      >
        {offsets.map((offset) => (
          <path
            key={offset}
            transform={`translate(${offset * 3} ${offset * 8})`}
            d='M-60 105 C70 0 95 173 179 93 S257 -12 345 19 S425 16 550 -52'
          />
        ))}
      </svg>
      <div className='flex flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2'>
        <div>
          <p className='font-bold font-mono text-[#cbf887] text-[11px] uppercase tracking-[0.18em]'>
            Latest project
          </p>
          <h2 className='font-bold text-3xl tracking-tight md:text-4xl'>
            Karst
          </h2>
        </div>
        <p className='order-last w-full text-[#d4e4dc] text-sm leading-snug md:order-none md:text-base'>
          An experimental AI builder for reshaping running apps.
        </p>
        <div className='flex items-center gap-2 font-semibold text-sm'>
          {desktop && (
            <a
              href='https://karstbox.port80.ch/'
              target='_blank'
              rel='noopener noreferrer'
              className='inline-flex items-center gap-2 rounded-lg bg-[#cbf887] px-4 py-2 text-[#102d25] hover:bg-[#deffa9] focus-visible:outline-offset-2'
            >
              Sandbox <ArrowUpRight size={16} aria-hidden='true' />
            </a>
          )}
          <a
            href='https://github.com/gnovotny/karst'
            target='_blank'
            rel='noopener noreferrer'
            className='inline-flex items-center gap-2 rounded-lg border border-white/30 bg-black/20 px-3 py-2 hover:bg-white/10 focus-visible:outline-offset-2'
          >
            <Github size={16} aria-hidden='true' /> GitHub
          </a>
        </div>
      </div>
      {desktop && animate && (
        <img
          src='/assets/karst-demo.webp'
          width='448'
          height='336'
          alt='Karst updating an app as an AI agent edits it'
          className='w-[36%] rounded-lg ring-1 ring-white/15'
        />
      )}
    </aside>
  )
}
