import { PAGE_SIZE, clampPage } from '@/lib/paging';

test('page size is 20', () => expect(PAGE_SIZE).toBe(20));
test('steps back when the page is past the end', () => expect(clampPage(3, 41)).toBe(2));
test('empty set stays on page 0', () => expect(clampPage(0, 0)).toBe(0));
test('an exactly full last page is kept', () => expect(clampPage(1, 40)).toBe(1));
