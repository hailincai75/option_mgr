import { plotState } from './plotState'

/**
 * Stands in for `@ant-design/plots`, which draws on canvas (jsdom lacks it): each chart shows the
 * data it was given. Use it in every test that renders charts:
 *
 *     vi.mock('@ant-design/plots', () => import('../test/plotsMock'))
 *
 * Test files share a worker's modules (`isolate: false`), so a chart keeps the mock of the file
 * that loaded it first; with different mocks per file the result depends on the order.
 */

interface PlotProps {
  data?: unknown
}

function plot(name: string, data: unknown) {
  if (plotState.throwFor === name) throw new Error(`${name} failed`)
  return <div data-testid={`plot-${name}`} data-rows={JSON.stringify(data)} />
}

export const DualAxes = ({ data }: PlotProps) => plot('DualAxes', data)
export const Bar = ({ data }: PlotProps) => plot('Bar', data)
export const Column = ({ data }: PlotProps) => plot('Column', data)
export const Pie = ({ data }: PlotProps) => plot('Pie', data)
