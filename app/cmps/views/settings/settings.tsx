import { useShallowState } from '@/store'
import { useEffect, useState } from 'react'
import { canStartWebGPU } from '√/webgpu/compute'
import { THEME } from '../../../consts'
import { reload } from '../../../utils/misc'
import { resetDisplaySettings } from '../../../utils/settings'
import { VOROFORCE_PRESET } from '../../../vf'
import { CoreSettingsWidget } from '../../common/core-settings/core-settings-widget'
import {
  defaultCellLimit,
  defaultPreset,
} from '../../common/core-settings/defaults'
import { SettingsSwitch } from '../../common/core-settings/settings-switch'
import { SmallScreenWarning } from '../../common/small-screen-warning'
import { useTheme } from '../../layout'
import { Button } from '../../ui/button'
import { ScrollArea } from '../../ui/scroll-area'
import { HoverTooltip } from '../../ui/tooltip'

export const Settings = () => {
  const {
    deviceType,
    setOpen,
    voroforce,
    userConfig,
    setUserConfig,
    setPlayedIntro,
    voroforceDevSceneEnabled,
    setVoroforceDevSceneEnabled,
    canChangeTheme,
  } = useShallowState((state) => ({
    deviceType: state.ua.getDevice().type,
    setOpen: state.setSettingsOpen,
    voroforce: state.voroforce,
    userConfig: state.userConfig,
    setUserConfig: state.setUserConfig,
    setPlayedIntro: state.setPlayedIntro,
    voroforceDevSceneEnabled: state.voroforceDevSceneEnabled,
    setVoroforceDevSceneEnabled: state.setVoroforceDevSceneEnabled,
    canChangeTheme:
      state.preset === VOROFORCE_PRESET.minimal ||
      state.preset === VOROFORCE_PRESET.mobile,
  }))

  const { theme, setTheme } = useTheme()

  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const sync = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  const reset = async () => {
    const preset = defaultPreset(deviceType)
    const gpu =
      voroforce?.canvas.dataset.renderer === 'webgpu' ||
      (await canStartWebGPU())
    resetDisplaySettings(
      preset,
      defaultCellLimit(preset, gpu ? 'webgpu' : 'webgl', deviceType),
    )
    const url = new URL(window.location.href)
    for (const key of [
      'renderer',
      'simulation',
      'preset',
      'depth',
      'geometry',
      'meshRounding',
      'cells',
      'resolution',
      'depthMode',
      'search',
    ])
      url.searchParams.delete(key)
    window.history.replaceState(window.history.state, '', url)
    reload()
  }

  return (
    <>
      <header className='flex h-9 shrink-0 items-center justify-center'>
        <div className='h-1 w-14 rounded-full bg-foreground/30' />
      </header>
      <ScrollArea
        data-vaul-no-drag
        className='min-h-0 w-full cursor-default bg-background/60'
        innerClassName='max-h-[calc(95dvh-8rem)]'
      >
        <div className='flex w-full flex-col gap-4 p-4 md:pr-10 md:pl-6'>
          <SmallScreenWarning />
          <CoreSettingsWidget
            showEngine
            devTools={
              <SettingsSwitch
                label='Dev tools'
                description='Show performance statistics and simulation controls.'
                className='max-md:hidden'
                id='dev-tools'
                checked={Boolean(userConfig.devTools)}
                onCheckedChange={(checked) => {
                  setUserConfig({ ...userConfig, devTools: checked })
                  if (checked) {
                    voroforce?.initDevTools(true)
                  } else {
                    voroforce?.disposeDevTools()
                  }
                }}
              />
            }
            voronoiControls={
              <SettingsSwitch
                label='Cell seeds'
                description='Show the points that determine cell boundaries.'
                id='show-cell-seeds'
                checked={voroforceDevSceneEnabled}
                onCheckedChange={(checked) => {
                  setVoroforceDevSceneEnabled(checked)
                }}
              />
            }
            onSubmit={() => window.location.reload()}
          >
            {canChangeTheme && (
              <SettingsSwitch
                label='Bright mode'
                description='Switch to a light background.'
                id='light-mode'
                checked={theme === THEME.light}
                onCheckedChange={(checked) => {
                  setTheme(checked ? THEME.light : THEME.dark)
                }}
              />
            )}
            <SettingsSwitch
              label='Fullscreen'
              description='Expand the gallery to fill your screen.'
              className='max-md:hidden'
              id='fullscreen'
              checked={fullscreen}
              onCheckedChange={(checked) => {
                if (!checked) {
                  if (document.fullscreenElement) void document.exitFullscreen()
                  return
                }
                document.documentElement
                  .requestFullscreen({ navigationUI: 'show' })
                  .catch((err) => {
                    alert(
                      `An error occurred while trying to switch into fullscreen mode: ${err.message} (${err.name})`,
                    )
                  })
              }}
            />
          </CoreSettingsWidget>
        </div>
      </ScrollArea>
      <footer className='flex w-full shrink-0 flex-row justify-between gap-3 p-4 md:gap-6 md:px-6'>
        <Button variant='outline' onClick={() => setOpen(false)}>
          Close
        </Button>
        <div className='flex gap-3'>
          <HoverTooltip description='Restore display defaults and reload. Keeps favorites and custom links.'>
            <Button variant='outline' onClick={reset}>
              Reset
            </Button>
          </HoverTooltip>
          <Button
            variant='outline'
            onClick={() => {
              setPlayedIntro(false)
              reload()
            }}
          >
            Replay Intro
          </Button>
        </div>
      </footer>
    </>
  )
}
