import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './app'
import ErrorBoundary from './cmps/common/error-boundary'
import config from './config'
import { store } from './store'
import { animateDocTitleSuffix } from './utils/anim'
import { initTelemetry } from './utils/telemetry/init-telemetry'
import { initVoroforce } from './vf'
import { DEFAULT_VOROFORCE_MODE } from './vf/consts'
import { resolvePreset } from './vf/utils/config'
import { Voroforce } from './voroforce'
import './styles.css'

initTelemetry()

window.addEventListener('DOMContentLoaded', () => {
  const urlParams = new URLSearchParams(window.location.search)
  const disableUIOverrideParam = urlParams.get('disableUI')
  const noLoaderUI = urlParams.get('noLoaderUI') === '1'
  if (noLoaderUI) {
    // Bypass first-run setup for this launch without saving any preferences.
    store.setState({
      mode: DEFAULT_VOROFORCE_MODE,
      preset: resolvePreset(urlParams, store.getState().preset),
    })
  }
  if (!config.disableUI && !disableUIOverrideParam) {
    // biome-ignore lint/style/noNonNullAssertion: exists
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <ErrorBoundary>
          <App noLoaderUI={noLoaderUI} />
          <Voroforce />
        </ErrorBoundary>
      </StrictMode>,
    )
  } else {
    void initVoroforce({ force: true })
  }
  animateDocTitleSuffix()
})
