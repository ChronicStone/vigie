/** Comptoir Lune, the invented shop of the demo, at 14:43 on the day worker-2 stopped. The same facts as in the app. */
export type Order = { id: number; customer: string; paid: string; waited: string }
export const HELD: readonly Order[] = [
  { id: 7781, customer: 'Hôtel des Trois Écluses', paid: '€412.60', waited: '41 min' },
  { id: 7782, customer: 'Café Sirocco', paid: '€86.00', waited: '40 min' },
  { id: 7783, customer: 'Claire Vasseur', paid: '€42.90', waited: '37 min' },
  { id: 7784, customer: 'Théâtre des Deux Rives', paid: '€1,204.00', waited: '34 min' },
  { id: 7785, customer: 'Atelier Brun', paid: '€318.40', waited: '31 min' },
  { id: 7786, customer: 'Nils Aubert', paid: '€27.50', waited: '27 min' },
  { id: 7787, customer: 'Ottavia Greco', paid: '€64.00', waited: '24 min' },
  { id: 7788, customer: 'Librairie du Quai', paid: '€142.20', waited: '21 min' },
  { id: 7789, customer: 'Jonas Weber', paid: '€58.00', waited: '17 min' },
  { id: 7790, customer: 'Garage Morvan', paid: '€233.70', waited: '14 min' },
  { id: 7791, customer: 'Maison Lenoir & Filles', paid: '€96.30', waited: '10 min' },
  { id: 7792, customer: 'Studio Plume', paid: '€74.00', waited: '7 min' },
  { id: 7793, customer: 'Imani Okafor', paid: '€31.80', waited: '4 min' },
  { id: 7794, customer: 'Boulangerie Saint-Éloi', paid: '€18.60', waited: '1 min' },
]
