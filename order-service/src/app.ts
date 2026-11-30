import 'reflect-metadata';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import hpp from 'hpp';
import { NODE_ENV, PORT, ORIGIN, CREDENTIALS } from '@config';
import { Routes } from '@interfaces/routes.interface';
import { ErrorMiddleware } from '@middlewares/error.middleware';
import { logger } from '@utils/logger';
import { metricsMiddleware } from '@/lib/metrics';
import { requestContext } from '@/middlewares/request-context.middleware';
import { Lifecycle } from '@/lib/lifecycle';

export class App {
  public app: express.Application;
  public env: string;
  public port: string | number;

  constructor(routes: Routes[], private readonly lifecycle?: Lifecycle) {
    this.app = express();
    this.app.set('trust proxy', Number(process.env.TRUST_PROXY) || false);
    this.env = NODE_ENV || 'development';
    this.port = PORT || 5000;

    this.initializeMiddlewares();
    this.initializeRoutes(routes);
    this.initializeErrorHandling();
  }

  public listen() {
    // Add health check endpoint
    this.app.get('/health', (req, res) => res.status(200).send('OK'));
    return this.app.listen(this.port, () => {
      logger.info(`=================================`);
      logger.info(`======= ENV: ${this.env} =======`);
      logger.info(`🚀 App listening on the port ${this.port}`);
      logger.info(`=================================`);
    });
  }

  public getServer() {
    return this.app;
  }

  private initializeMiddlewares() {
    // First, so that nothing else runs for a request refused during shutdown.
    if (this.lifecycle) this.app.use(this.lifecycle.middleware);
    this.app.use(metricsMiddleware);
    this.app.use(cors({ origin: ORIGIN, credentials: CREDENTIALS }));
    this.app.use(hpp());
    this.app.use(helmet());
    this.app.use(compression());
    // Stripe signs the raw bytes, so this route's body must not be parsed as JSON first.
    this.app.use('/webhooks/stripe', express.raw({ type: 'application/json' }));
    this.app.use(express.json());
    this.app.use(express.urlencoded({ extended: true }));
    this.app.use(cookieParser());
    this.app.use(requestContext);
  }

  private initializeRoutes(routes: Routes[]) {
    routes.forEach(route => {
      this.app.use('/', route.router);
    });
  }

  private initializeErrorHandling() {
    this.app.use(ErrorMiddleware);
  }
}
