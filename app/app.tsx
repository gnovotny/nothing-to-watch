import { useState } from 'react'
import { Navbar, ThemeProvider } from './cmps/layout'
import PrimaryViews from './cmps/views'
import { Intro } from './cmps/views/intro'
import { Voroforce } from './voroforce'

import { store, useShallowState } from './store'
import { VOROFORCE_MODE } from './vf/consts'

function Loader({ onContinue }: { onContinue?: () => void }) {
  // Wait for the actual backend on repeat visits. Mounting Intro even
  // briefly starts its fade and installs its resize cover.
  const show = useShallowState(
    (state) =>
      !state.preset ||
      state.mode === VOROFORCE_MODE.intro ||
      (!!state.voroforce &&
        state.voroforce.canvas.dataset.renderer !== 'webgpu'),
  )
  return show ? <Intro onContinue={onContinue} /> : null
}

const App = ({ noLoaderUI = false }: { noLoaderUI?: boolean }) => {
  // A returning visitor can have a preset and still need to confirm the
  // updated intro. Keep their choices available while the engine waits.
  const [setup, setSetup] = useState(() => {
    const { mode, preset } = store.getState()
    return !noLoaderUI && (mode === VOROFORCE_MODE.intro || !preset)
  })
  return (
    <ThemeProvider>
      {!setup && (
        <>
          <Navbar />
          <PrimaryViews />
          <Voroforce />
        </>
      )}
      {!noLoaderUI && (
        <Loader onContinue={setup ? () => setSetup(false) : undefined} />
      )}
    </ThemeProvider>
  )
}

export default App
