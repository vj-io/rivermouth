# Agentboxd, as it really answers

`message.json` is one message fetched from the live service on 25 December 2026: a test letter we sent to the Maumee's inbox from an ordinary mail account. The writer's name, address, message id, mail server names, network addresses and the service's ids are replaced. Header lines that only identify the sending account are left out. Nothing else is changed.

`webhook-message-received.json` is the example body that the service publishes for a webhook with ids only (`GET /v1/webhooks/events`), unchanged.
