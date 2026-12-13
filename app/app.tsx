import { Navbar, ThemeProvider } from './cmps/layout'
import PrimaryViews from './cmps/views'
import { Intro } from './cmps/views/intro'

import { useShallowState } from './store'
import { VOROFORCE_MODE } from './vf/consts'

function Loader() {
  // Wait for the actual backend on repeat visits. Mounting Intro even
  // briefly starts its fade and installs its resize cover.
  const show = useShallowState(
    (state) =>
      !state.playedIntro ||
      !state.preset ||
      state.mode === VOROFORCE_MODE.intro ||
      (!!state.voroforce &&
        state.voroforce.canvas.dataset.renderer !== 'webgpu'),
  )
  return show ? <Intro /> : null
}

const App = ({ noLoaderUI = false }: { noLoaderUI?: boolean }) => (
  <ThemeProvider>
    <Navbar />
    <PrimaryViews />
    {!noLoaderUI && <Loader />}
  </ThemeProvider>
)

export default App
