// BICC-BUY-001: registered, property-less, authored guidance. It reads and writes no record and never calls a model.
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { buyerGuidanceResult, classifyBuyerRequest } from '../support/buyerGuidance';

registerCapabilityHandler('buyer.guidance', async (envelope) => buyerGuidanceResult(classifyBuyerRequest(envelope.message, { buyerMode: true }) ?? 'GENERAL'));
