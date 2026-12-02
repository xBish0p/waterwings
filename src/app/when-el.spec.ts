import { whenEl } from './when-el';

describe('whenEl', () => {
  afterEach(() => document.getElementById('when-el-test')?.remove());

  it('runs at once when the element is there', () => {
    const d = document.createElement('div');
    d.id = 'when-el-test';
    document.body.appendChild(d);
    let got: HTMLElement | undefined;
    whenEl('when-el-test', (el) => (got = el));
    expect(got).toBe(d);
  });

  it('waits for the element to appear, and gives up after its tries', () => {
    jasmine.clock().install();
    try {
      let got: HTMLElement | undefined;
      whenEl('when-el-test', (el) => (got = el), 5, 10);
      jasmine.clock().tick(20);
      expect(got).toBeUndefined();
      const d = document.createElement('div');
      d.id = 'when-el-test';
      document.body.appendChild(d);
      jasmine.clock().tick(10);
      expect(got).toBe(d);
      let never = false;
      whenEl('when-el-missing', () => (never = true), 3, 10);
      jasmine.clock().tick(100);
      expect(never).toBeFalse();
    } finally {
      jasmine.clock().uninstall();
    }
  });
});
