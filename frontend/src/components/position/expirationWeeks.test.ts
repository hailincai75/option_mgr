import { weekLabel } from './expirationWeeks'

it('formats week labels (Q282)', () => {
  expect(weekLabel('2026-12-14', '2026-12-20')).toBe('12-14 ~ 12-20')
})
