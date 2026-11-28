import { render, screen } from '@testing-library/react';
import { Button } from '@/components/ui/button';

test('shadcn button renders through the @ alias and jsdom setup', () => {
  render(<Button>Go</Button>);
  expect(screen.getByRole('button', { name: 'Go' })).toBeInTheDocument();
});
