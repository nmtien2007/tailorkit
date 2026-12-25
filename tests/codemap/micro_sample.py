"""A realistic 4-service shop (FastAPI, NestJS, Spring, Go) talking over Kafka and RabbitMQ. File contents are data."""

SHOP = {
    "docker-compose.yml": """services:
  orders:
    build: ./services/orders
    environment:
      ORDER_EVENTS_TOPIC: order.events
  notifications:
    build:
      context: ./services/notifications
  billing:
    build: ./services/billing
  shipping:
    build: ./services/shipping
  kafka:
    image: bitnami/kafka
  rabbit:
    image: rabbitmq:3
""",
    # --- FastAPI: publishes order events (Kafka), consumes payments (Kafka) ---------------------------------------
    "services/orders/Dockerfile": "FROM python:3.12\n",
    "services/orders/app/main.py": """from fastapi import FastAPI
from app.events import publisher, listen_payments

app = FastAPI()
""",
    "services/orders/app/topics.py": """ORDER_CREATED = "order.created"
PAYMENT_DONE = "payment.completed"
""",
    "services/orders/app/events.py": """import json
from aiokafka import AIOKafkaConsumer, AIOKafkaProducer

from app.topics import ORDER_CREATED, PAYMENT_DONE


class Publisher:
    def __init__(self, producer: AIOKafkaProducer):
        self.producer = producer

    async def order_created(self, order):
        await self.producer.send_and_wait(ORDER_CREATED, json.dumps(order).encode())


publisher = Publisher


async def listen_payments():
    consumer = AIOKafkaConsumer(PAYMENT_DONE, bootstrap_servers="kafka:9092", group_id="orders")
    await consumer.start()
""",
    # --- NestJS: consumes order events, sends email through RabbitMQ ----------------------------------------------
    "services/notifications/Dockerfile": "FROM node:20\n",
    "services/notifications/package.json": '{"name": "notifications", "dependencies": {"@nestjs/microservices": "^10"}}',
    "services/notifications/src/main.ts": "import { NestFactory } from '@nestjs/core'\nasync function bootstrap() {}\nbootstrap()\n",
    "services/notifications/src/order.controller.ts": """import { Controller } from '@nestjs/common'
import { EventPattern, Payload } from '@nestjs/microservices'
import { MailQueue } from './queues'

@Controller()
export class OrderController {
  @EventPattern('order.created')
  async onCreated(@Payload() data: any) {
    await this.mail.send(data)
  }
}
""",
    "services/notifications/src/mailer.ts": """import * as amqp from 'amqplib'

export async function enqueue(ch: amqp.Channel, body: Buffer) {
  ch.sendToQueue('mail.outgoing', body)
}
""",
    "services/notifications/src/queues.ts": "export const MailQueue = 'mail.outgoing'\n",
    # --- Spring: consumes order events, publishes payment results (topic from application.yml) ---------------------
    "services/billing/Dockerfile": "FROM eclipse-temurin:21\n",
    "services/billing/pom.xml": "<project><artifactId>billing</artifactId></project>",
    "services/billing/src/main/resources/application.yml": """app:
  topics:
    orders: order.created
    payments: payment.completed
""",
    "services/billing/src/main/java/shop/billing/OrderListener.java": """package shop.billing;

import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

@Component
public class OrderListener {
    private final KafkaTemplate<String, String> kafka;

    public OrderListener(KafkaTemplate<String, String> kafka) { this.kafka = kafka; }

    @KafkaListener(topics = "${app.topics.orders}", groupId = "billing")
    public void onOrder(String payload) {
        kafka.send("payment.completed", payload);
        kafka.send(System.getenv("AUDIT_TOPIC"), payload);
    }
}
""",
    # --- Go: consumes mail queue from RabbitMQ, publishes shipping events ----------------------------------------
    "services/shipping/Dockerfile": "FROM golang:1.22\n",
    "services/shipping/go.mod": "module shop/shipping\n\ngo 1.22\n",
    "services/shipping/main.go": """package main

import (
	"github.com/segmentio/kafka-go"
	amqp "github.com/rabbitmq/amqp091-go"
)

const mailQueue = "mail.outgoing"

func run(ch *amqp.Channel) {
	ch.Consume(mailQueue, "", true, false, false, false, nil)
	w := &kafka.Writer{Addr: nil, Topic: "shipment.created"}
	_ = w
	r := kafka.NewReader(kafka.ReaderConfig{Topic: "payment.completed", GroupID: "shipping"})
	_ = r
}

func main() {}
""",
}
