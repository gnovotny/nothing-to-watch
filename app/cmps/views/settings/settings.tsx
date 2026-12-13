import { useShallowState } from '@/store'
import { useState } from 'react'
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
import { Modal } from '../../common/modal'
import { SmallScreenWarning } from '../../common/small-screen-warning'
import { useTheme } from '../../layout'
import { Button } from '../../ui/button'
import { ScrollArea } from '../../ui/scroll-area'
import { HoverTooltip } from '../../ui/tooltip'

export const Settings = () => {
  const {
    deviceType,
    open,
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
    open: state.settingsOpen,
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

  const [fullscreen, setFullscreen] = useState(false)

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
    <Modal
      rootProps={{
        open: open,
        onClose: () => setOpen(false),
      }}
      overlay
      handle={false}
      innerContentProps={{ className: 'flex max-h-[95dvh] flex-col' }}
      headerProps={{ className: 'pointer-events-auto static shrink-0' }}
      header={
        <header className='flex h-9 items-center justify-center'>
          <div className='h-1 w-14 rounded-full bg-foreground/30' />
        </header>
      }
      footerProps={{ className: 'pointer-events-auto static shrink-0' }}
      footer={
        <footer className='flex w-full flex-row justify-between gap-3 p-4 md:gap-6 md:p-6'>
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
      }
    >
      <ScrollArea
        data-vaul-no-drag
        className='min-h-0 w-full cursor-default bg-background/60'
        innerClassName='max-h-[calc(95dvh-8rem)]'
      >
        <div className='flex w-full flex-col gap-4 p-4 md:gap-6 md:p-6 md:pr-10'>
          <SmallScreenWarning />
          <CoreSettingsWidget
            showEngine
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
            <SettingsSwitch
              label='Fullscreen'
              description='Expand the gallery to fill your screen.'
              className='max-md:hidden'
              id='fullscreen'
              checked={fullscreen}
              onCheckedChange={(checked) => {
                if (checked) {
                  const el = document.documentElement
                  const onFullscreenChange = () => {
                    if (!document.fullscreenElement) {
                      setFullscreen(false)
                    }
                    el.removeEventListener(
                      'fullscreenchange',
                      onFullscreenChange,
                    )
                  }
                  el.requestFullscreen({ navigationUI: 'show' })
                    .then(() => {
                      setFullscreen(true)
                      el.addEventListener(
                        'fullscreenchange',
                        onFullscreenChange,
                      )
                    })
                    .catch((err) => {
                      alert(
                        `An error occurred while trying to switch into fullscreen mode: ${err.message} (${err.name})`,
                      )
                    })
                } else {
                  if (document.fullscreenElement) {
                    document.exitFullscreen().then(() => {
                      setFullscreen(false)
                    })
                  } else {
                    setFullscreen(false)
                  }
                }
              }}
            />
          </CoreSettingsWidget>
        </div>
      </ScrollArea>
    </Modal>
  )
}
