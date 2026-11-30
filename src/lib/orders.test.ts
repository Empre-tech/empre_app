import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byCustomer, orderSaid, readyMessage, shoppingList, spokenOrderLines, supplierMessage } from './orders.ts';

const lines = [
  { name: 'Nike Air Max', qty: 2, party_id: 'j', party: { id: 'j', name: 'Juana Pérez', phone: '3001112222' } },
  { name: 'Gorra Puma', qty: 1, party_id: 'c', party: { id: 'c', name: 'Carlos' } },
  { name: 'nike air max', qty: 1, party_id: 'j', party: { id: 'j', name: 'Juana Pérez' } },
  { name: 'Medias', qty: 3 },
];

test('shoppingList suma lo mismo de varios clientes', () => {
  assert.deepEqual(shoppingList(lines), [
    { name: 'Nike Air Max', qty: 3 },
    { name: 'Gorra Puma', qty: 1 },
    { name: 'Medias', qty: 3 },
  ]);
});

test('supplierMessage no lleva los nombres de los clientes', () => {
  const m = supplierMessage(lines, { business: 'Calzado Paso Firme', supplier: 'Andrés Gómez', number: 4 });
  assert.match(m, /^Hola, Andrés\. Te escribo de Calzado Paso Firme\. Te hago este pedido \(n\.º 4\):/);
  assert.match(m, /• 3 × Nike Air Max/);
  assert.doesNotMatch(m, /Juana/);
});

test('byCustomer agrupa por cliente y deja al final lo que no tiene cliente', () => {
  const g = byCustomer(lines);
  assert.deepEqual(g.map((x) => [x.name, x.lines.length]), [['Juana Pérez', 2], ['Carlos', 1], ['Sin cliente', 1]]);
});

test('readyMessage avisa al cliente', () => {
  assert.equal(readyMessage('Juana Pérez', lines.slice(0, 1)), 'Hola, Juana. Ya llegó tu pedido (2 × Nike Air Max). ¿Cuándo pasas por él?');
});

test('spokenOrderLines entiende varios renglones con su cliente', () => {
  assert.deepEqual(spokenOrderLines('anota 2 camisas talla M para Juana, una gorra puma para carlos y 3 medias para Juana'), [
    { qty: 2, name: 'Camisas talla M', customer: 'Juana' },
    { qty: 1, name: 'Gorra puma', customer: 'Carlos' },
    { qty: 3, name: 'Medias', customer: 'Juana' },
  ]);
});

test('spokenOrderLines con el cliente al principio', () => {
  assert.deepEqual(spokenOrderLines('Para Doña Rosa: 2 jeans y una correa'), [
    { qty: 2, name: 'Jeans', customer: 'Doña Rosa' },
    { qty: 1, name: 'Correa', customer: 'Doña Rosa' },
  ]);
  assert.deepEqual(spokenOrderLines('zapatos new balance 204L talla 40'), [{ qty: 1, name: 'Zapatos new balance 204L talla 40', customer: null }]);
});

test('spokenOrderLines: el cliente con nombre completo y en minúscula, después del último «para»', () => {
  assert.deepEqual(spokenOrderLines('2 yogures de fresa para jesús david olivera posada'), [{ qty: 2, name: 'Yogures de fresa', customer: 'Jesús David Olivera Posada' }]);
  assert.deepEqual(spokenOrderLines('una crema para manos para Rosa'), [{ qty: 1, name: 'Crema para manos', customer: 'Rosa' }]);
});

test('orderSaid reconoce lo que va a un pedido', () => {
  assert.equal(orderSaid('Juana me encargó 2 yogures de fresa'), 'para Juana: 2 yogures de fresa');
  assert.equal(orderSaid('anota en el pedido 2 camisetas para Carlos'), '2 camisetas para Carlos');
  assert.equal(orderSaid('pedido: una gorra para Rosa'), 'una gorra para Rosa');
  assert.equal(orderSaid('agrega 3 medias para Juana al pedido'), '3 medias para Juana');
  assert.equal(orderSaid('vendí 2 camisetas'), null);
  assert.equal(orderSaid('agrega zapatos nike a 200 mil'), null);
  assert.deepEqual(spokenOrderLines(orderSaid('doña Rosa me encargó 2 jeans y una correa') ?? ''), [
    { qty: 2, name: 'Jeans', customer: 'Rosa' },
    { qty: 1, name: 'Correa', customer: 'Rosa' },
  ]);
});
