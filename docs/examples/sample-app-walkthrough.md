---
title: "Sample Shop walkthrough: a real glight run, step by step"
description: "A real glight run on the Sample Shop app: four device screenshots from a two-product cart scenario, the assertions behind them, and what each step proves."
---

# Sample Shop walkthrough: a real `glight` run

Sample Shop is the repository's deterministic Flutter fixture: an e-commerce
app with a bundled catalog and no network. `glight` drives it the same way a
user would, by launching the installed APK and tapping what is on screen. The
screenshots below were captured during an actual run of the
`cart_two_products_quantities` scenario on an Android emulator, at its
checkpoints.

## What the scenario does

The scenario adds two different products to the cart and proves the cart kept
both quantities straight:

1. launch the app on the home screen;
2. open **Wireless Earbuds** and add it at the default quantity, 1;
3. go back, open **Smart Watch**, raise the stepper from 1 to 2 and then to 3;
4. add the watch, return home and open the cart;
5. check that the cart holds exactly two line items with the right quantities.

Every target is on-screen text or an accessibility label. The fixture's stable
semantics ids are deliberately not used, so the scenario exercises the same
perception path it would use on an unfamiliar app.

## The run, in four screens

![Sample Shop home screen after launch, showing the product grid with Wireless Earbuds, Smart Watch, Ceramic Mug Set, Bluetooth Speaker and the cart icon](../assets/screenshots/sample-app-cart-step-01-launch.png)

**`launch_app`.** The app is installed, launched and rendered: the product grid
shows the bundled catalog and the cart badge is empty. This is the checkpoint
the scenario pairs with `home_loaded`, the visual-state assertion that the home
screen finished loading.

![Wireless Earbuds product detail screen showing the $59.99 price, a quantity stepper at 1, a favourite icon and the Add to cart button](../assets/screenshots/sample-app-cart-step-02-open-product-a.png)

**`open_product_a`.** Tapping the Wireless Earbuds card opened the right detail
screen: the title, the `$59.99` price, the stepper still at 1 and the **Add to
cart** button are all visible. The next step taps that button at the default
quantity.

![Smart Watch product detail screen with the quantity stepper at 3 and an Added to cart confirmation along the bottom](../assets/screenshots/sample-app-cart-step-06-add-to-cart-qty3.png)

**`increment_qty_b_to_3`, then `add_to_cart_b`.** Two taps on the plus control
took the Smart Watch quantity from 1 to 3, and **Add to cart** produced the
confirmation bar. The screenshot ties the visible quantity to the product that
was just added; the cart screen below is where the quantity is checked.

![Cart screen listing Wireless Earbuds at Qty 1 for $59.99 and Smart Watch at Qty 3 for $387.00, with a Checkout button](../assets/screenshots/sample-app-cart-step-09-validate-cart.png)

**`open_cart`.** The cart shows exactly two rows: Wireless Earbuds at Qty 1 for
`$59.99`, and Smart Watch at Qty 3 for `$387.00` (3 × `$129.00`). Six
assertions follow this step, five of them mechanical: the line-item count is
exactly 2, both products are present, the Earbuds row contains `Qty 1` and the
Watch row contains `Qty 3`. The sixth, `cart_loaded`, is a visual-state check
that the screen finished loading.

## What the walkthrough shows

- **The steps are readable as a user journey.** Each screenshot is a checkpoint
  the scenario asked for, not a frame picked after the fact, so the evidence
  lines up with the JSON step that produced it.
- **The assertions are about outcomes, not taps.** No screenshot asserts that a
  tap happened; the cart assertions check the state the taps were supposed to
  create — two products, two quantities, one cart.
- **The fixture is not the point.** Sample Shop exists so the CLI can be tested
  end to end. The same scenario shape works on a real app; the
  [Notesnook case study](../case-studies/notesnook.md) runs it against an
  encrypted React Native notes app the project does not control.

## Reproduce it

The run used `cart_two_products_quantities.json`, the two-product cart scenario
in the sample app's workspace. Build and install the debug APK, point `glight`
at `sample-app`, and replay the file with `glight run`; the
[Sample Shop README](https://github.com/sh3lan93/mobile-automator/blob/main/sample-app/README.md#local-setup)
has the commands. The screenshots are 1280 × 2856 emulator captures, so they
include the status bar and system navigation, not a cropped marketing image.
