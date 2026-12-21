import { describe, expect, it, vi } from 'vitest';

vi.mock('./desktop', () => ({ desktopHost: null }));

import { isOpaqueGradientLayer, removeGradientBackgroundLayers } from './export-pdf';

describe('isOpaqueGradientLayer', () => {
  it('accepts opaque linear, radial, conic, and repeating gradients', () => {
    expect(
      isOpaqueGradientLayer(
        'linear-gradient(96deg, rgb(246, 166, 96) 0%, rgb(247, 84, 42) 46%, rgb(227, 0, 24) 100%)',
      ),
    ).toBe(true);
    expect(
      isOpaqueGradientLayer('radial-gradient(circle, rgb(246, 166, 96) 0%, rgb(227, 0, 24) 100%)'),
    ).toBe(true);
    expect(
      isOpaqueGradientLayer('repeating-linear-gradient(45deg, #f6a660 0 20px, #e30018 20px 40px)'),
    ).toBe(true);
    expect(isOpaqueGradientLayer('conic-gradient(#f6a660, #f7542a, #e30018)')).toBe(true);
    expect(
      isOpaqueGradientLayer('linear-gradient(90deg, rgba(255, 0, 0, 1), rgba(0, 0, 255, 1))'),
    ).toBe(true);
    expect(
      isOpaqueGradientLayer('linear-gradient(90deg, oklch(0.7 0.15 50), oklch(0.5 0.2 25))'),
    ).toBe(true);
    expect(
      isOpaqueGradientLayer('linear-gradient(90deg, rgb(255 0 0 / 100%), color(srgb 0 0 1 / 1))'),
    ).toBe(true);
  });

  it('rejects gradients containing any translucent or transparent color stop', () => {
    expect(
      isOpaqueGradientLayer(
        'radial-gradient(circle, rgba(246, 166, 96, 0.25) 0%, rgba(0, 0, 0, 0) 70%)',
      ),
    ).toBe(false);
    expect(isOpaqueGradientLayer('linear-gradient(90deg, rgb(0, 0, 0) 0%, transparent 100%)')).toBe(
      false,
    );
    expect(isOpaqueGradientLayer('linear-gradient(90deg, rgb(255 0 0 / 50%), rgb(0 0 255))')).toBe(
      false,
    );
    expect(
      isOpaqueGradientLayer('linear-gradient(90deg, oklch(0.7 0.15 50 / 0.4), oklch(0.5 0.2 25))'),
    ).toBe(false);
    expect(isOpaqueGradientLayer('linear-gradient(90deg, #ff000080, #0000ff)')).toBe(false);
    expect(isOpaqueGradientLayer('linear-gradient(90deg, #f008, #00ff)')).toBe(false);
    expect(
      isOpaqueGradientLayer(
        'linear-gradient(90deg, oklch(calc(0.5 + 0.1) 0.2 30 / 0.5), oklch(0.5 0.2 25))',
      ),
    ).toBe(false);
  });
});

describe('removeGradientBackgroundLayers', () => {
  it('preserves opaque gradients while stripping translucent overlays', () => {
    const opaque =
      'linear-gradient(96deg, rgb(246, 166, 96) 0%, rgb(247, 84, 42) 46%, rgb(227, 0, 24) 100%)';
    expect(removeGradientBackgroundLayers(opaque)).toEqual({
      backgroundImage: opaque,
      keptIndices: [0],
      layerCount: 1,
    });

    const translucent = 'radial-gradient(circle, rgba(255, 0, 0, 0.3), transparent)';
    expect(removeGradientBackgroundLayers(translucent)).toEqual({
      backgroundImage: 'none',
      keptIndices: [],
      layerCount: 1,
    });

    expect(removeGradientBackgroundLayers(`${translucent}, ${opaque}`)).toEqual({
      backgroundImage: opaque,
      keptIndices: [1],
      layerCount: 2,
    });
  });

  it('keeps url() raster layers alongside opaque gradients and drops translucent veils', () => {
    expect(
      removeGradientBackgroundLayers(
        'linear-gradient(90deg, rgba(0, 0, 0, 0.6), transparent), url("/hero.jpg")',
      ),
    ).toEqual({
      backgroundImage: 'url("/hero.jpg")',
      keptIndices: [1],
      layerCount: 2,
    });
  });
});
