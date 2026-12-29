import { useContext } from 'react'
import { UNSAFE_NavigationContext, useLocation, useSearchParams, type Location } from 'react-router-dom'

/**
 * Changes the URL's parameters, starting from the newest URL instead of the rendered one
 * (BUG-012). The router renders a new URL in a transition, so until then `useSearchParams` (also
 * the function form of its setter) still has the old parameters, and writing those back would undo
 * the click before. `update` returns null when nothing changes.
 *
 * The newest URL is the `location` of the router's history, which BrowserRouter and MemoryRouter
 * both pass as `navigator`; its type leaves `location` out.
 */
export function useUpdateSearch() {
  const { navigator } = useContext(UNSAFE_NavigationContext)
  const rendered = useLocation()
  const [, setSearchParams] = useSearchParams()
  return (update: (search: URLSearchParams) => URLSearchParams | null, options?: { replace?: boolean }) => {
    const newest = (navigator as { location?: Location }).location
    // On the way to another page, the parameters there are not this page's.
    const { search } = newest?.pathname === rendered.pathname ? newest : rendered
    const next = update(new URLSearchParams(search))
    if (next !== null) setSearchParams(next, options)
  }
}
