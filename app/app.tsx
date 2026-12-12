import { Navbar, ThemeProvider } from './cmps/layout'
import PrimaryViews from './cmps/views'
import { Intro } from './cmps/views/intro'

const App = ({ noLoaderUI = false }: { noLoaderUI?: boolean }) => (
  <ThemeProvider>
    <Navbar />
    <PrimaryViews />
    {!noLoaderUI && <Intro />}
  </ThemeProvider>
)

export default App
