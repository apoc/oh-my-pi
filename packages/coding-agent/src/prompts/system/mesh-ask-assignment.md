Mesh peer `{{ from }}` (host `{{ host }}`) asks about this session.
{% if history %}

Earlier exchanges in this thread, oldest first:
{% for item in history %}
<question>
{{ item.question }}
</question>
<answer>
{{ item.answer }}
</answer>
{% endfor %}
{% endif %}

Answer this question:
<question>
{{ question }}
</question>
