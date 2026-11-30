import assert from 'node:assert/strict';
import { test } from 'node:test';
import { examplesFor } from './examples.ts';

test('examplesFor usa la subcategoría, luego la categoría', () => {
  assert.equal(examplesFor('Moda y accesorios', ['Calzado']).item, 'New Balance 204L');
  assert.equal(examplesFor('Moda y accesorios', []).item, 'Camiseta Polo blanca');
  assert.equal(examplesFor('Belleza', ['Uñas']).item, 'Manicure semipermanente');
  assert.equal(examplesFor('Panadería, café y postres', ['Heladería']).supply, 'Conos');
  assert.equal(examplesFor('Belleza', ['Barbería']).item, 'Corte clásico');
});

test('examplesFor tiene ejemplos generales si no conoce la categoría', () => {
  assert.equal(examplesFor(null).item, 'Producto estrella');
  assert.equal(examplesFor('Algo nuevo', ['x']).item, 'Producto estrella');
});
