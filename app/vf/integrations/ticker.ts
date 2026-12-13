import { store } from '../../store'
import { handleTransitioningUniforms, initPerformanceMonitor } from '../utils'

export const handleTicker = () => {
  const {
    voroforce,
    configUniforms: { transitioning: transitioningUniforms },
  } = store.getState()

  if (!voroforce) return

  const performanceMonitor = initPerformanceMonitor()
  store.setState({
    performanceMonitor,
  })

  voroforce.ticker.listen('tick', (() => {
    handleTransitioningUniforms(transitioningUniforms)
    if (document.hidden) performanceMonitor.reset()
    else performanceMonitor.onTick()
  }) as unknown as EventListener)

  voroforce.listen('visibilityChange', performanceMonitor.reset)
}
