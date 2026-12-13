import { GithubIcon } from 'lucide-react'

import { store, useShallowState } from '@/store'
import type { PropsWithChildren } from 'react'
import config from '../../../config'
import { cn } from '../../../utils/tw'
import { Hotkeys } from '../../common/hotkeys'
import { ModalFooter, ModalHeader } from '../../common/modal'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '../../ui/accordion'
import { Button } from '../../ui/button'
import { ScrollArea } from '../../ui/scroll-area'

const Link = ({ children, href }: PropsWithChildren<{ href: string }>) => (
  <a
    href={href}
    target='_blank'
    rel='noreferrer noopener'
    className='font-bold underline underline-offset-2'
  >
    {children}
  </a>
)

const ToggleVoroforceDevMode = () => {
  const { voroforceDevSceneEnabled, setVoroforceDevSceneEnabled } = store()

  return (
    <Button
      onClick={() => setVoroforceDevSceneEnabled(!voroforceDevSceneEnabled)}
      size='sm'
      className='mx-1 cursor-pointer'
    >
      {voroforceDevSceneEnabled ? 'Hide cell seeds' : 'Show cell seeds'}
    </Button>
  )
}

const items = [
  {
    title: 'About',
    content: (
      <>
        <p>
          The silver screen's heyday is arguably behind us. Luckily, we have
          over a hundred years of cinema to fall back on.
        </p>
        <br />
        <p>
          This gallery features 50,000 of the most <i>popular*</i> films based
          on <Link href={config.tmdbUrl}>TMDB</Link> data from early 2025. The
          most popular films cluster around the center of the grid.
        </p>
        <br />
        <p>
          <small>
            <i>*Not to be confused with the highest-rated films.</i>
          </small>
        </p>
      </>
    ),
  },
  {
    title: 'Controls',
    content: (
      <>
        <Hotkeys />
        <p className='mt-3'>
          In Preview, shake the mouse to freeze the focus. Move the pointer back
          over the focused poster to resume browsing, or click another poster to
          move there.
        </p>
      </>
    ),
    className: 'hidden mouse:block',
  },
  {
    title: 'Technical TL;DR',
    content: (
      <>
        <p>
          A custom force simulation moves thousands of points, one for each film
          poster. They form a Voronoi diagram or a flexible mesh. On supported
          devices, WebGPU handles both simulation and rendering. The gallery
          falls back to WebGL 2 when needed.
        </p>
        <br />
        <Button variant='default' asChild>
          <a
            href={config.sourceCodeUrl}
            target='_blank'
            rel='noreferrer noopener'
          >
            <GithubIcon /> Source code
          </a>
        </Button>
      </>
    ),
  },
  {
    title: 'Voronoi',
    content: (
      <>
        <p>
          <Link href='https://en.wikipedia.org/wiki/Voronoi_diagram'>
            Voronoi diagrams
          </Link>{' '}
          are fascinating. Once you know what to look for, you’ll spot them
          everywhere, from{' '}
          <Link href='https://www.google.com/search?q=examples+of+voronoi+patterns+in+nature'>
            nature
          </Link>{' '}
          to art and architecture. I wanted to see how they’d work as a way to
          browse films.
        </p>
        <br />
        <p>
          In a Voronoi diagram, each point, or seed, gets the area closest to
          it. Here, the seeds stay loosely tied to a grid. Horizontal distances
          count 1.5 times as much as vertical ones, giving the cells their
          poster proportions. Some presets also give the focused seed more
          weight so its poster takes up more room.
        </p>
        <br />
        <p className='hidden md:inline-block'>
          <ToggleVoroforceDevMode /> In Voronoi mode, distortion can make the
          seeds appear off-center.
        </p>
        <p className='mt-3'>
          As it turns out, simply distorting a grid works rather well too. See
          Mesh.
        </p>
      </>
    ),
  },
  {
    title: 'Mesh',
    content: (
      <p>
        In Mesh mode, neighboring posters share corners. As one poster moves,
        the grid bends around it. This gives the gallery a more regular shape
        and takes less work to render, especially at high resolutions. Mesh is
        available with WebGPU in Minimal and Depth.
      </p>
    ),
  },
  {
    title: 'Force simulation',
    content: (
      <>
        <p>
          The force simulation draws inspiration from{' '}
          <Link href='https://github.com/d3/d3-force'>d3-force</Link>. Each
          poster moves in response to its neighbors, its original grid position
          and the pointer.
        </p>
        <br />
        <p>
          With WebGPU, the GPU updates poster positions and draws the results
          directly. With WebGL 2, JavaScript normally calculates the motion and
          can run that work in a separate worker.
        </p>
      </>
    ),
  },
  {
    title: 'Shaders',
    content: (
      <>
        <p>
          Much of the shader code draws on the work of creators on{' '}
          <Link href='https://shadertoy.com'>Shadertoy</Link>. Some portions
          come directly from their shaders.
        </p>
        <br />
        <p>
          In Voronoi mode, the shaders work out which poster covers each pixel
          by checking nearby cells and likely matches from the previous frame.
          At higher resolutions, WebGPU can search once for a small block of
          pixels, then refine the result for each pixel.
        </p>
        <br />
        <p>
          Mesh skips that search. The GPU draws each poster directly as a
          four-sided shape that bends with the grid.
        </p>
      </>
    ),
  },
  {
    title: 'Rendering thousands of posters',
    content: (
      <>
        <p>
          Posters are packed into large images called texture atlases. The
          gallery loads them on demand at different resolutions. The smallest
          posters are just 4 × 6 pixels.
        </p>
        <br />
        <p>
          If you’re interested in visualizing large numbers of images but find
          this project a bit silly, check out the (unrelated) project{' '}
          <Link href='https://github.com/pleonard212/pix-plot'>pix-plot</Link>.
        </p>
      </>
    ),
  },
  {
    title: 'Copyright Disclaimer',
    content: (
      <>
        <p>
          <b>This is a non-commercial project</b> for educational and
          informational purposes. All rights to third-party materials remain
          with their respective owners. If you own material featured here and
          have concerns about its use, please{' '}
          <Link href={`mailto:${config.contactEmail}`}>contact me</Link>. I’ll
          address the issue promptly.
        </p>
        <br />
        <p className='pb-6'>
          The film data comes from{' '}
          <Link href='https://www.kaggle.com/datasets/asaniczka/tmdb-movies-dataset-2023-930k-movies/data'>
            Kaggle’s TMDB Movies Dataset
          </Link>{' '}
          and is available under the{' '}
          <Link href='http://opendatacommons.org/licenses/by/1.0/'>
            Open Data Commons Attribution License
          </Link>
          .
        </p>
      </>
    ),
  },
]

export const About = () => {
  const { setOpen } = useShallowState((state) => ({
    setOpen: state.setAboutOpen,
  }))

  return (
    <>
      <ModalHeader>
        <div className='flex h-18 w-full bg-gradient-to-t from-0% from-transparent via-60% via-background to-100% to-background max-md:hidden' />
      </ModalHeader>
      <ScrollArea
        className='not-landscape:w-full not-landscape:rounded-t-3xl bg-background/60 lg:w-full lg:rounded-3xl landscape:h-full landscape:rounded-l-3xl'
        innerClassName='max-h-[calc(100vh-var(--spacing)*6*2)]'
      >
        <Accordion
          type='multiple'
          className='w-full p-6 pb-18 md:pr-10 lg:pt-12 lg:pb-24'
          defaultValue={['About', 'Controls', 'Technical TL;DR']}
        >
          {items.map(({ title, content, className }) => (
            <AccordionItem
              key={title}
              value={title}
              className={cn('w-full cursor-auto', className)}
            >
              <AccordionTrigger className='w-full cursor-pointer font-bold text-lg uppercase leading-none underline-offset-3 [&>svg]:size-6'>
                {title}
              </AccordionTrigger>
              <AccordionContent className='text-base'>
                {content}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </ScrollArea>
      <ModalFooter>
        <div className='flex w-full flex-row justify-between gap-3 bg-gradient-to-b from-0% from-transparent via-60% via-background to-100% to-background p-6 pt-24 md:gap-6'>
          <Button variant='outline' onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>
      </ModalFooter>
    </>
  )
}
