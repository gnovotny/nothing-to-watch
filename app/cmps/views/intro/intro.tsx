import { useEffect, useReducer, useState } from 'react'
import { useShallowState } from '../../../store'
import { cn } from '../../../utils/tw'
import { VOROFORCE_MODE } from '../../../vf'
import { OBSCURE_VISUAL_DEFECTS } from '../../../vf/consts'
import { CoreSettingsWidget } from '../../common/core-settings/core-settings-widget'
import { FadeTransition } from '../../common/fade-transition'
import { SmallScreenWarning } from '../../common/small-screen-warning'

import { KarstBanner } from './karst-banner'

export const Intro = ({ onContinue }: { onContinue?: () => void }) => {
  const [setup] = useState(!!onContinue)

  const visible = useIntroVisible()

  return (
    <FadeTransition
      className={cn(
        'fixed inset-x-0 top-0 z-60 flex h-dvh w-full flex-col items-center overflow-y-auto bg-background px-5 duration-700',
        {
          '!duration-0': visible,
        },
      )}
      visible={visible}
      transitionOptions={{
        initialEntered: visible,
        timeout: visible ? 0 : 700,
      }}
    >
      {setup && (
        <FadeTransition
          visible={!!onContinue}
          className='flex w-full shrink-0 justify-center pt-4 duration-500 md:pt-6'
          transitionOptions={{ initialEntered: !!onContinue, timeout: 500 }}
        >
          <KarstBanner />
        </FadeTransition>
      )}
      <div className='flex w-full max-w-[42rem] flex-1 flex-col items-stretch'>
        <div className='flex flex-1 items-center justify-center py-6'>
          <h1 className='font-black text-4xl leading-none md:text-5xl md:leading-none'>
            <span className='inline-flex'>
              <span className='max-md:hidden'>"</span>
              <i>There's nothing</i>
            </span>{' '}
            <span className='relative inline-flex'>
              <i>to watch</i>
              <span className='max-md:hidden'>"</span>
              <span className='absolute bottom-0 left-full after:animate-ellipsis' />
            </span>
          </h1>
        </div>
        {setup && (
          <FadeTransition
            visible={!!onContinue}
            className='w-full pb-6 duration-500 md:pb-10'
            transitionOptions={{ mountOnEnter: false, timeout: 500 }}
          >
            <SmallScreenWarning />
            <CoreSettingsWidget
              onSubmit={onContinue}
              submitLabel='Continue'
              submitVisibility='always'
            />
            <MoviesDatasetLicenseInfo />
          </FadeTransition>
        )}
      </div>
    </FadeTransition>
  )
}

const MoviesDatasetLicenseInfo = () => (
  <span className='inline-flex text-xxs text-zinc-600 leading-none dark:text-zinc-300'>
    Contains information from Kaggle's "Full TMDB Movies Dataset" which is made
    available under the ODC Attribution License.
  </span>
)

const DEFAULT_REVEAL_SCREEN_DELAY = 1200
const DEFAULT_PREVIEW_MODE_REVEAL_SCREEN_DELAY = 600
let hideScreen = OBSCURE_VISUAL_DEFECTS
function useIntroVisible() {
  const { introRequired, voroforceMediaPreloaded, revealScreenDelay } =
    useShallowState((state) => ({
      introRequired: state.mode === VOROFORCE_MODE.intro && !state.playedIntro,
      voroforceMediaPreloaded: state.voroforceMediaPreloaded,
      revealScreenDelay: state.config?.revealScreenDelay
        ? (state.config.revealScreenDelay.modes?.[state.mode] ??
          state.config.revealScreenDelay.default)
        : state.mode === VOROFORCE_MODE.preview
          ? DEFAULT_PREVIEW_MODE_REVEAL_SCREEN_DELAY
          : DEFAULT_REVEAL_SCREEN_DELAY,
    }))

  if (OBSCURE_VISUAL_DEFECTS) {
    const [, forceUpdate] = useReducer((x) => x + 1, 0)
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentional
    useEffect(() => {
      setTimeout(() => {
        hideScreen = false
        forceUpdate()
      }, revealScreenDelay)
    }, [])

    useEffect(() => {
      let timeout: NodeJS.Timeout
      const onResize = () => {
        hideScreen = true
        forceUpdate()
        clearTimeout(timeout)
        timeout = setTimeout(() => {
          hideScreen = false
          forceUpdate()
        }, revealScreenDelay)
      }
      window.addEventListener('resize', onResize)
      return () => {
        window.removeEventListener('resize', onResize)
      }
    }, [revealScreenDelay])
  }

  return introRequired || hideScreen || !voroforceMediaPreloaded
}
