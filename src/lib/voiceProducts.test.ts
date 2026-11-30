import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addedProductsText, dictatedProducts, productName, splitPrice, tidyName } from './voiceProducts.ts';

const shoes = ['Tenis', 'Zapatos', 'Sandalias', 'Botas', 'Accesorios'];
const sport = ['Ropa deportiva', 'Calzado', 'Implementos', 'Suplementos'];
const barber = ['Cortes', 'Barba', 'Cejas'];

test('productName quita la palabra genérica cuando hay sección y lo que queda es marca o modelo', () => {
  assert.deepEqual(productName('zapatos new balance 204L', shoes), { name: 'New Balance 204L', section: 'Zapatos' });
  assert.deepEqual(productName('tenis nike air max 90', sport), { name: 'Nike Air Max 90', section: 'Calzado' });
  assert.deepEqual(productName('zapatos lacoste', shoes), { name: 'Lacoste', section: 'Zapatos' });
});

test('productName deja el nombre completo si no es marca o no hay sección', () => {
  assert.deepEqual(productName('corte clásico', barber), { name: 'Corte clásico', section: 'Cortes' });
  assert.deepEqual(productName('zapatos de cuero', shoes), { name: 'Zapatos de cuero', section: 'Zapatos' });
  assert.deepEqual(productName('zapatos nike', barber), { name: 'Zapatos Nike', section: null });
});

test('tidyName arregla mayúsculas de marcas y modelos', () => {
  assert.equal(tidyName('new balance 204l'), 'New Balance 204L');
  assert.equal(tidyName('audífonos jbl tune 510bt'), 'Audífonos JBL Tune 510BT');
  assert.equal(tidyName('iphone 13 de 128gb'), 'iPhone 13 de 128GB');
});

test('splitPrice lee el precio del final y no confunde modelos', () => {
  assert.deepEqual(splitPrice('zapatos nike a 350 mil'), { rest: 'zapatos nike', price: 350000 });
  assert.deepEqual(splitPrice('gorra puma 50 lucas'), { rest: 'gorra puma', price: 50000 });
  assert.deepEqual(splitPrice('camiseta 80000'), { rest: 'camiseta', price: 80000 });
  assert.deepEqual(splitPrice('camiseta por doscientos cincuenta mil pesos'), { rest: 'camiseta', price: 250000 });
  assert.deepEqual(splitPrice('new balance 204'), { rest: 'new balance 204', price: null });
  assert.deepEqual(splitPrice('jugo a 500'), { rest: 'jugo', price: 500 });
});

test('dictatedProducts separa una lista dictada', () => {
  const r = dictatedProducts('zapatos new balance 204L a $350.000, camiseta adidas 80 mil y gorra puma 50 mil', [...shoes, 'Camisetas', 'Gorras']);
  assert.deepEqual(r, [
    { name: 'New Balance 204L', price: 350000, section: 'Zapatos' },
    { name: 'Adidas', price: 80000, section: 'Camisetas' },
    { name: 'Puma', price: 50000, section: 'Gorras' },
  ]);
});

test('dictatedProducts no corta «corte y barba» sin precio en medio', () => {
  assert.deepEqual(dictatedProducts('corte y barba 25 mil', barber).map((p) => [p.name, p.price]), [['Corte y barba', 25000]]);
  assert.deepEqual(dictatedProducts('corte 15 mil y barba 10 mil', barber).map((p) => [p.name, p.price]), [['Corte', 15000], ['Barba', 10000]]);
});

test('dictatedProducts con comas y sin precios', () => {
  assert.deepEqual(dictatedProducts('estos productos: arroz, aceite y panela', []).map((p) => p.name), ['Arroz', 'Aceite', 'Panela']);
  assert.deepEqual(dictatedProducts('zapatos new balance 204L', shoes).map((p) => p.name), ['New Balance 204L']);
});

test('addedProductsText conserva las comas de la lista', () => {
  assert.equal(addedProductsText('Agrega a mi inventario: zapatos Nike 200 mil, gorra 50 mil'), 'zapatos Nike 200 mil, gorra 50 mil');
  assert.equal(addedProductsText('quiero agregar zapatos new balance 204L en mi inventario'), 'zapatos new balance 204L');
  assert.equal(addedProductsText('vendí dos camisas'), null);
});

const shop = ['Granos y abarrotes', 'Bebidas', 'Lácteos y huevos', 'Carnes y pollo', 'Snacks y dulces', 'Aseo del hogar', 'Cuidado personal'];

test('dictatedProducts en una tienda: secciones por lo que es y sin repetir el verbo', () => {
  assert.deepEqual(dictatedProducts('agregar a mi inventario pan de leche 1200 también agregar litro de leche 6000', shop), [
    { name: 'Pan de leche', price: 1200, section: 'Granos y abarrotes' },
    { name: 'Litro de leche', price: 6000, section: 'Lácteos y huevos' },
  ]);
  assert.deepEqual(dictatedProducts('agrega gaseosa 3 mil y jabón rey 2 mil', shop).map((p) => p.section), ['Bebidas', 'Aseo del hogar']);
});

test('productName: pan va a Panes en una panadería', () => {
  assert.equal(productName('pan de queso', ['Panes', 'Pasteles y tortas', 'Galletas', 'Bebidas']).section, 'Panes');
});
