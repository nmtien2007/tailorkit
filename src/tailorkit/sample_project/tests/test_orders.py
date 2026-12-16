from shop.orders import place_order


def test_place_order():
    assert place_order(1, 10.0).total == 10.0
