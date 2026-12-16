import { useEffect, useState } from 'react'

/** NV-080 D1: desktop means a viewport of at least 1024 CSS px; 1023 and below is narrow. */
export const DESKTOP_MIN_WIDTH = 1024

const QUERY = `(min-width: ${DESKTOP_MIN_WIDTH}px)`

function isDesktopNow(): boolean {
  return window.innerWidth >= DESKTOP_MIN_WIDTH
}

export function useDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(isDesktopNow)

  useEffect(() => {
    const update = () => setIsDesktop(isDesktopNow())
    const media = window.matchMedia(QUERY)
    media.addEventListener('change', update)
    window.addEventListener('resize', update)
    update()
    return () => {
      media.removeEventListener('change', update)
      window.removeEventListener('resize', update)
    }
  }, [])

  return isDesktop
}
