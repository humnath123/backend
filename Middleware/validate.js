/**
 * Joi validation middleware.
 *
 * Validated values are written back to req.body (safe, it is a plain object)
 * and to req.validated[source] for query/params, because Express defines
 * req.query as a getter that cannot be reassigned. Unknown keys are stripped
 * so nothing unexpected reaches the services.
 */

const SOURCES = ['body', 'query', 'params'];

/**
 * @param {import('joi').Schema} schema
 * @param {'body'|'query'|'params'} source
 */
function validate(schema, source = 'body') {
  if (!SOURCES.includes(source)) throw new Error(`Unsupported validation source: ${source}`);

  return (req, res, next) => {
    const input = req[source] === undefined || req[source] === null ? {} : req[source];

    const { value, error } = schema.validate(input, {
      abortEarly: false,
      convert: true,
      stripUnknown: true,
    });

    if (error) {
      const fieldErrors = {};
      for (const detail of error.details) {
        fieldErrors[detail.path.join('.') || source] = detail.message;
      }
      return res.status(400).json({
        status: 'error',
        code: 400,
        message: error.details[0].message,
        fieldErrors,
      });
    }

    if (source === 'body') {
      req.body = value;
    } else {
      req.validated = req.validated || {};
      req.validated[source] = value;
    }

    next();
  };
}

module.exports = {
  validate,
  validateBody: (schema) => validate(schema, 'body'),
  validateQuery: (schema) => validate(schema, 'query'),
  validateParams: (schema) => validate(schema, 'params'),
};
