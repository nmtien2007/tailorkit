from shop.models import Order


def charge(order: Order) -> bool:
    return order.total > 0
