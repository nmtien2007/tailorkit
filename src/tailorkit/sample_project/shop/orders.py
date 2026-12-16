from shop.models import Order
from shop.payment import charge


def place_order(order_id: int, total: float) -> Order:
    order = Order(order_id, total)
    if not charge(order):
        raise ValueError("payment failed")
    return order
