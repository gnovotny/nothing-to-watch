import { useDeferredValue, useLayoutEffect, useState } from 'react'
import { store, useShallowState } from '../../store'
import { Modal } from '../common/modal'
import { About } from './about'
import { Favorites } from './favorites'
import { FilmPreview, FilmViewDrawer } from './film'
import { HotkeysView } from './hotkeys'
import { LowFpsAlert } from './low-fps-alert'
import { Settings } from './settings'

function SidePanel() {
  const active = useShallowState((state) =>
    state.settingsOpen
      ? 'settings'
      : state.aboutOpen
        ? 'about'
        : state.favoritesOpen
          ? 'favorites'
          : null,
  )
  const ticker = useShallowState((state) => state.voroforce?.ticker)
  const open = !!active
  useLayoutEffect(() => {
    if (!open || !ticker || !('fpsLimit' in ticker)) return
    const previous = ticker.fpsLimit
    ticker.fpsLimit = previous ? Math.min(previous, 30) : 30
    return () => {
      ticker.fpsLimit = previous
    }
  }, [open, ticker])

  // Let clicks and canvas frames interrupt the more expensive panel mount.
  const visible = useDeferredValue(active)
  // Retain the last contents while the drawer slides out.
  const [panel, setPanel] = useState(visible)
  if (visible && panel !== visible) setPanel(visible)
  if (!panel) return null
  const settings = panel === 'settings'
  return (
    <Modal
      rootProps={{
        // Provide the portal target up front so panel content can mount in the deferred render.
        container: document.body,
        open: !!visible,
        onClose: () =>
          store.setState({
            settingsOpen: false,
            aboutOpen: false,
            favoritesOpen: false,
          }),
      }}
      overlay
      handle={!settings}
      innerContentProps={{
        className: settings ? 'flex max-h-[95dvh] flex-col' : undefined,
      }}
      contentProps={{
        onAnimationEnd: (event) => {
          if (event.target === event.currentTarget && !visible) setPanel(null)
        },
        onPointerDownOutside: (event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('[data-panel-toggle]')
          )
            event.preventDefault()
        },
      }}
    >
      {settings ? <Settings /> : panel === 'about' ? <About /> : <Favorites />}
    </Modal>
  )
}

const PrimaryViews = () => (
  <>
    <SidePanel />
    <FilmPreview />
    <FilmViewDrawer />
    <LowFpsAlert />
    <HotkeysView />
  </>
)

export default PrimaryViews
