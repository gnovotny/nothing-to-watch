import {
  Component,
  createRef,
  useDeferredValue,
  useLayoutEffect,
  useState,
} from 'react'
import { store, useShallowState } from '../../store'
import { Modal } from '../common/modal'
import { About } from './about'
import { Favorites } from './favorites'
import { FilmPreview, FilmViewDrawer } from './film'
import { HotkeysView } from './hotkeys'
import { LowFpsAlert } from './low-fps-alert'
import { Settings } from './settings'

type Panel = 'settings' | 'about' | 'favorites'

// Measure the outgoing contents before React replaces them. Keep the drawer
// and overlay mounted, and let the new panel size itself normally afterwards.
class PanelBody extends Component<{ panel: Panel }> {
  private body = createRef<HTMLDivElement>()
  private transition?: Animation

  getSnapshotBeforeUpdate(previous: { panel: Panel }) {
    if (previous.panel === this.props.panel) return null
    return this.body.current?.offsetHeight ?? null
  }

  componentDidUpdate(
    _previous: { panel: Panel },
    _state: unknown,
    height: number | null,
  ) {
    const body = this.body.current
    if (!body || height === null) return
    this.transition?.cancel()
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    this.transition = body.animate(
      [
        { height: `${height}px`, opacity: 0.45 },
        { height: `${body.offsetHeight}px`, opacity: 1 },
      ],
      { duration: 200, easing: 'cubic-bezier(0.22, 0.75, 0.35, 1)' },
    )
  }

  render() {
    const { panel } = this.props
    return (
      <div ref={this.body} className='relative h-full overflow-hidden'>
        {panel === 'settings' ? (
          <div className='flex max-h-[95dvh] flex-col'>
            <Settings />
          </div>
        ) : panel === 'about' ? (
          <About />
        ) : (
          <Favorites />
        )}
      </div>
    )
  }
}

function SidePanel() {
  const active = useShallowState<Panel | null>((state) =>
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
      handle={panel !== 'settings'}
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
      <PanelBody panel={panel} />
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
